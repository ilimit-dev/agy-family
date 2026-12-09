// Admin console REST routes (/api/admin/* — strict same-origin, zero wildcard CORS).

import { deviceVersionReports } from '../version-reports.mjs';
import { encodeInviteUri } from '../../../core/src/invite.mjs';
import { clampSyncIntervalSeconds } from '../../../core/src/sync-interval-policy.mjs';
import { randomId, randomToken, sha256Hex } from '../crypto.mjs';
import {
  adminJsonRes,
  ALLOWED_SETTINGS_KEYS,
  buildSubscriptionQuotaParams,
  inferPublicOrigin,
  parseMemberEmailInput,
  parseQuotaPctInput,
  readJsonBody,
  runBatchedWrites,
  safeDecodeURIComponent,
  SERVER_VERSION,
  UPSERT_SUBSCRIPTION_QUOTA_SQL,
} from '../http-utils.mjs';
import {
  maybeAlertLowMasterQuota,
  maybeAlertMemberQuotaThresholds,
  reportQuotaChange,
} from '../quota-alerts.mjs';
import { MAX_FAMILY_MEMBERS } from '../schema.mjs';
import {
  buildAdminAuditDiagnostics,
  buildBoardPayload,
  buildEffectivePricingTable,
  checkOfflineMembersAndAlert,
  computeCreditsReconciliation,
  computeMemberCapsSnapshot,
  evaluateMemberLockState,
  getPeriodWindow,
  loadMasterSubscriptionQuota,
  loadSettings,
  normalizeMemberLockMode,
  normalizeSubscriptionQuotaPayload,
  resolveFamilyQuotas,
  sanitizeLockReason,
  syncServerPricingCache,
} from '../stats.mjs';
import { deviceCoverageSql, recordPoolChanges } from '../usage-coverage.mjs';
import { dispatchWebhook, sendDedupedAlert, validateWebhookUrl } from '../webhooks.mjs';

export async function handleAdminRoute({ request, url, path, now, ctx }) {
  if (!path.startsWith('/api/admin/')) return null;

  const { db, publicBaseUrl, envDefaults, fetchFn, auth } = ctx;
  const authErr = await auth.requireAdmin(request, now, url);
  if (authErr) return authErr;

  if (request.method === 'GET' && path === '/api/admin/overview') {
    const settings = await loadSettings(db, envDefaults);
    const membersRows = await db.all(
      "SELECT id, name, role, color, quota_pct, expected_email_hash, email_hint, email_address, last_account_status, daily_cap_usd, weekly_cap_usd, cycle_cap_usd, active, created_at, last_seen_at, last_client_kind, last_client_version, lock_mode, lock_reason, lock_until, locked_at FROM members ORDER BY CASE WHEN role = 'manager' THEN 0 ELSE 1 END, created_at ASC",
    );
    const resolvedQuotas = resolveFamilyQuotas((membersRows || []).filter((m) => m.active));
    const overviewBoard = await buildBoardPayload(db, { period: 'today', envDefaults, now });
    const boardMemberById = new Map((overviewBoard.members || []).map((bm) => [bm.id, bm]));
    let deviceRows = [];
    try {
      deviceRows = await db.all(deviceCoverageSql);
    } catch {
      deviceRows = [];
    }
    const devicesByMember = new Map();
    for (const d of deviceRows || []) {
      const list = devicesByMember.get(d.member_id) || [];
      list.push({
        deviceId: d.device_id,
        platform: d.platform || '',
        clientKind: d.client_kind || '',
        clientVersion: d.client_version || '',
        lastIp: d.last_ip || '',
        lastCountry: d.last_country || '',
        lastCity: d.last_city || '',
        lastSeenAt: d.last_seen_at || null,
        firstSeenAt: d.first_seen_at || null,
        usageThroughAt: d.through_at || null,
      });
      devicesByMember.set(d.member_id, list);
    }

    const reports = await deviceVersionReports(db, settings.minClientVersion);
    const members = await Promise.all((membersRows || []).map(async (m) => {
      const q = resolvedQuotas.get(m.id);
      const bm = boardMemberById.get(m.id) || null;
      const mCaps = m.active ? await computeMemberCapsSnapshot(db, m, settings, now) : { capStatus: 'ok', capReason: '' };
      const mResetAt = bm?.subscriptionUsage?.[bm?.limitingQuotaPool || 'gemini']?.resetAt || overviewBoard.summary.quotaResetAt || null;
      const lock = evaluateMemberLockState({
        member: m,
        settings,
        quotaMode: overviewBoard.summary.quotaMode,
        quotaStatus: bm ? bm.quotaStatus : 'ok',
        quotaProvisional: Boolean(bm?.quotaProvisional),
        capStatus: mCaps.capStatus,
        capReason: mCaps.capReason,
        resetAt: mResetAt,
        now,
      });
      return {
        ...m,
        expected_email_hash: m.expected_email_hash || null,
        account_bound: Boolean(m.expected_email_hash),
        account_status: m.expected_email_hash ? m.last_account_status || 'unknown' : 'unbound',
        effective_quota_pct: q ? q.quotaPct : 0,
        is_auto_quota: q ? q.isAutoQuota : m.quota_pct === null || m.quota_pct === undefined,
        lock,
        versionReports: reports.get(m.id) || [],
        devices: devicesByMember.get(m.id) || [],
      };
    }));
    const snapshots = await db.all(
      'SELECT id, balance, note, recorded_at FROM credit_snapshots ORDER BY recorded_at DESC LIMIT 20',
    );
    const alerts = await db.all(
      'SELECT alert_key, kind, summary, sent_at FROM alert_log ORDER BY sent_at DESC LIMIT 20',
    );
    let integrityEvents = [];
    try {
      integrityEvents = await db.all(
        'SELECT id, member_id, member_name, kind, severity, summary, detected_at FROM integrity_events ORDER BY detected_at DESC LIMIT 30',
      );
    } catch {
      integrityEvents = [];
    }
    const masterSubscriptionQuota = await loadMasterSubscriptionQuota(db, now);
    const auditDiagnostics = await buildAdminAuditDiagnostics(db, {
      members,
      settings,
      masterSubscriptionQuota,
      integrityEvents,
      now,
    });
    return adminJsonRes({
      settings,
      serverVersion: SERVER_VERSION,
      pricingTable: buildEffectivePricingTable(settings),
      masterSubscriptionQuota,
      members,
      maxMembers: MAX_FAMILY_MEMBERS,
      snapshots,
      alerts,
      integrityEvents,
      auditDiagnostics,
    });
  }

  if (request.method === 'POST' && path === '/api/admin/members') {
    const existingRows = await db.all('SELECT color FROM members');
    if ((existingRows || []).length >= MAX_FAMILY_MEMBERS) {
      return adminJsonRes(
        {
          error: `Google 家庭组最多支持 ${MAX_FAMILY_MEMBERS} 位成员（1 位家庭组管理员 + 5 位家庭成员）。`,
          maxMembers: MAX_FAMILY_MEMBERS,
        },
        400,
      );
    }

    const body = await readJsonBody(request);
    const name = String(body.name || '').trim().slice(0, 40);
    if (!name) return adminJsonRes({ error: 'Member name is required.' }, 400);
    const role = body.role === 'manager' ? 'manager' : 'member';
    const defaultPalette = ['#f54e00', '#1f8a65', '#3b7dd8', '#8b5cf6', '#c08532', '#cf2d56'];
    const usedColors = new Set((existingRows || []).map((r) => String(r.color || '').toLowerCase()));
    const nextAutoColor = defaultPalette.find((c) => !usedColors.has(c)) || defaultPalette[(existingRows || []).length % defaultPalette.length];
    const color = /^#[0-9a-fA-F]{6}$/.test(String(body.color || '')) ? body.color : nextAutoColor;
    const quotaPct = parseQuotaPctInput(body.quotaPct);
    const emailParsed = await parseMemberEmailInput(body.email);
    const expectedEmailHash = emailParsed.action === 'set' ? emailParsed.hash : null;
    const emailHint = emailParsed.action === 'set' ? emailParsed.hint : null;
    const emailAddress = emailParsed.action === 'set' ? emailParsed.email : null;
    const initAccountStatus = expectedEmailHash ? 'unknown' : 'unbound';
    const dailyCap = body.dailyCapUsd === null || body.dailyCapUsd === undefined ? null : Math.max(0, Number(body.dailyCapUsd));
    const weeklyCap = body.weeklyCapUsd === null || body.weeklyCapUsd === undefined ? null : Math.max(0, Number(body.weeklyCapUsd));
    const cycleCap = body.cycleCapUsd === null || body.cycleCapUsd === undefined ? null : Math.max(0, Number(body.cycleCapUsd));

    const id = randomId('mem');
    const token = randomToken('agf');
    const tokenHash = await sha256Hex(token);

    const stmts = [];
    // Google Family Group rule: only one family manager per group.
    if (role === 'manager') {
      stmts.push({
        sql: "UPDATE members SET role = 'member' WHERE role = 'manager'",
        params: [],
      });
    }
    stmts.push({
      sql: `INSERT INTO members (id, name, role, color, token_hash, expected_email_hash, email_hint, email_address, last_account_status, quota_pct, daily_cap_usd, weekly_cap_usd, cycle_cap_usd, active, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
      params: [
        id,
        name,
        role,
        color,
        tokenHash,
        expectedEmailHash,
        emailHint,
        emailAddress,
        initAccountStatus,
        quotaPct,
        dailyCap,
        weeklyCap,
        cycleCap,
        now,
      ],
    });
    await runBatchedWrites(db, stmts);

    const settings = await loadSettings(db, envDefaults);
    const origin = inferPublicOrigin(request, publicBaseUrl);
    const inviteUri = encodeInviteUri({
      url: origin,
      token,
      memberName: name,
      boardTitle: settings.boardTitle,
      viewKey: settings.boardViewKey || '',
      expectedEmailHash: expectedEmailHash || '',
    });

    return adminJsonRes(
      {
        ok: true,
        member: {
          id,
          name,
          role,
          color,
          quotaPct,
          accountBound: Boolean(expectedEmailHash),
          emailHint,
          emailAddress,
          dailyCapUsd: dailyCap,
          weeklyCapUsd: weeklyCap,
          cycleCapUsd: cycleCap,
        },
        token,
        inviteUri,
      },
      201,
    );
  }

  const rotateMatch = path.match(/^\/api\/admin\/members\/([^/]+)\/rotate$/);
  if (request.method === 'POST' && rotateMatch) {
    const id = safeDecodeURIComponent(rotateMatch[1]);
    const member = await db.get(
      'SELECT id, name, color, expected_email_hash, email_hint FROM members WHERE id = ?',
      [id],
    );
    if (!member) return adminJsonRes({ error: 'Member not found.' }, 404);

    const token = randomToken('agf');
    const tokenHash = await sha256Hex(token);
    await runBatchedWrites(db, [
      { sql: 'UPDATE members SET token_hash = ? WHERE id = ?', params: [tokenHash, id] },
      { sql: 'DELETE FROM web_sessions WHERE member_id = ?', params: [id] },
      { sql: 'DELETE FROM web_tickets WHERE member_id = ?', params: [id] },
    ]);

    const settings = await loadSettings(db, envDefaults);
    const origin = inferPublicOrigin(request, publicBaseUrl);
    const inviteUri = encodeInviteUri({
      url: origin,
      token,
      memberName: member.name,
      boardTitle: settings.boardTitle,
      viewKey: settings.boardViewKey || '',
      expectedEmailHash: member.expected_email_hash || '',
    });
    return adminJsonRes({
      ok: true,
      member: { id: member.id, name: member.name, color: member.color, emailHint: member.email_hint || null },
      token,
      inviteUri,
    });
  }

  const memberMatch = path.match(/^\/api\/admin\/members\/([^/]+)$/);
  if (memberMatch) {
    const id = safeDecodeURIComponent(memberMatch[1]);
    if (request.method === 'PATCH') {
      const existing = await db.get('SELECT * FROM members WHERE id = ?', [id]);
      if (!existing) return adminJsonRes({ error: 'Member not found.' }, 404);
      const body = await readJsonBody(request);
      const nextName = body.name !== undefined ? String(body.name).trim().slice(0, 40) || existing.name : existing.name;
      const nextRole =
        body.role !== undefined
          ? body.role === 'manager'
            ? 'manager'
            : 'member'
          : existing.role === 'manager'
            ? 'manager'
            : 'member';
      const nextColor =
        body.color !== undefined && /^#[0-9a-fA-F]{6}$/.test(String(body.color)) ? body.color : existing.color;
      const nextQuotaPct = body.quotaPct === undefined ? existing.quota_pct : parseQuotaPctInput(body.quotaPct);
      const nextDaily = body.dailyCapUsd === undefined ? existing.daily_cap_usd : body.dailyCapUsd === null ? null : Math.max(0, Number(body.dailyCapUsd));
      const nextWeekly = body.weeklyCapUsd === undefined ? existing.weekly_cap_usd : body.weeklyCapUsd === null ? null : Math.max(0, Number(body.weeklyCapUsd));
      const nextCycle = body.cycleCapUsd === undefined ? existing.cycle_cap_usd : body.cycleCapUsd === null ? null : Math.max(0, Number(body.cycleCapUsd));
      const nextActive = body.active === undefined ? existing.active : body.active ? 1 : 0;

      let nextLockMode = normalizeMemberLockMode(existing.lock_mode);
      if (body.lockMode !== undefined) {
        const rawLm = String(body.lockMode || '').trim().toLowerCase();
        if (!['auto', 'locked', 'unlocked'].includes(rawLm)) {
          return adminJsonRes({ error: 'Invalid lockMode (expected auto, locked, or unlocked).' }, 400);
        }
        nextLockMode = rawLm;
      }
      let nextLockReason = existing.lock_reason || null;
      if (body.lockReason !== undefined) {
        const cleanedReason = sanitizeLockReason(body.lockReason);
        nextLockReason = cleanedReason || null;
      } else if (body.lockMode !== undefined && nextLockMode === 'auto') {
        nextLockReason = null;
      }
      let nextLockUntil = existing.lock_until ? Number(existing.lock_until) : null;
      if (body.lockDurationHours !== undefined) {
        const hrs = Number(body.lockDurationHours);
        nextLockUntil = Number.isFinite(hrs) && hrs > 0 ? Math.round(now + Math.min(8760, hrs) * 3_600_000) : null;
      } else if (body.lockUntil !== undefined) {
        if (body.lockUntil === null || body.lockUntil === '') {
          nextLockUntil = null;
        } else {
          const ts = Number(body.lockUntil);
          if (!Number.isFinite(ts) || ts <= 0) {
            return adminJsonRes({ error: 'Invalid lockUntil timestamp.' }, 400);
          }
          nextLockUntil = Math.round(ts);
        }
      } else if (body.lockMode !== undefined && nextLockMode === 'auto') {
        nextLockUntil = null;
      }
      let nextLockedAt = existing.locked_at ? Number(existing.locked_at) : null;
      if (nextLockMode === 'locked') {
        if (normalizeMemberLockMode(existing.lock_mode) !== 'locked' || !nextLockedAt) {
          nextLockedAt = now;
        }
      } else {
        nextLockedAt = null;
      }

      const emailParsed = await parseMemberEmailInput(body.email);
      let nextExpectedHash = existing.expected_email_hash || null;
      let nextEmailHint = existing.email_hint || null;
      let nextEmailAddress = existing.email_address || null;
      let nextAccountStatus = existing.last_account_status || (nextExpectedHash ? 'unknown' : 'unbound');
      if (emailParsed.action === 'clear') {
        nextExpectedHash = null;
        nextEmailHint = null;
        nextEmailAddress = null;
        nextAccountStatus = 'unbound';
      } else if (emailParsed.action === 'set') {
        nextExpectedHash = emailParsed.hash;
        nextEmailHint = emailParsed.hint;
        nextEmailAddress = emailParsed.email;
        const lastHash = existing.last_email_hash ? String(existing.last_email_hash).trim().toLowerCase() : '';
        nextAccountStatus = lastHash ? (lastHash === nextExpectedHash ? 'verified' : 'mismatch') : 'unknown';
      }

      const stmts = [];
      if (nextRole === 'manager') {
        stmts.push({
          sql: "UPDATE members SET role = 'member' WHERE role = 'manager' AND id != ?",
          params: [id],
        });
      }
      stmts.push({
        sql: 'UPDATE members SET name = ?, role = ?, color = ?, expected_email_hash = ?, email_hint = ?, email_address = ?, last_account_status = ?, quota_pct = ?, daily_cap_usd = ?, weekly_cap_usd = ?, cycle_cap_usd = ?, active = ?, lock_mode = ?, lock_reason = ?, lock_until = ?, locked_at = ? WHERE id = ?',
        params: [
          nextName,
          nextRole,
          nextColor,
          nextExpectedHash,
          nextEmailHint,
          nextEmailAddress,
          nextAccountStatus,
          nextQuotaPct,
          nextDaily,
          nextWeekly,
          nextCycle,
          nextActive,
          nextLockMode,
          nextLockReason,
          nextLockUntil,
          nextLockedAt,
          id,
        ],
      });
      if (nextExpectedHash !== (existing.expected_email_hash || null)) {
        stmts.push({ sql: 'DELETE FROM device_odometers WHERE member_id = ?', params: [id] });
        stmts.push({ sql: 'DELETE FROM device_sync_coverage WHERE member_id = ?', params: [id] });
        stmts.push({ sql: 'DELETE FROM subscription_quotas WHERE scope = ?', params: [`member:${id}`] });
      }
      if (!nextActive) {
        stmts.push({ sql: 'DELETE FROM web_sessions WHERE member_id = ?', params: [id] });
        stmts.push({ sql: 'DELETE FROM web_tickets WHERE member_id = ?', params: [id] });
      }
      await runBatchedWrites(db, stmts);
      return adminJsonRes({
        ok: true,
        id,
        name: nextName,
        role: nextRole,
        quotaPct: nextQuotaPct,
        accountBound: Boolean(nextExpectedHash),
        emailHint: nextEmailHint,
        emailAddress: nextEmailAddress,
        accountStatus: nextAccountStatus,
        active: Boolean(nextActive),
        lockMode: nextLockMode,
        lockReason: nextLockReason,
        lockUntil: nextLockUntil,
        lockedAt: nextLockedAt,
      });
    }

    if (request.method === 'DELETE') {
      await runBatchedWrites(db, [
        { sql: 'DELETE FROM usage_buckets WHERE member_id = ?', params: [id] },
        { sql: 'DELETE FROM device_odometers WHERE member_id = ?', params: [id] },
        { sql: 'DELETE FROM device_sync_coverage WHERE member_id = ?', params: [id] },
        { sql: 'DELETE FROM device_version_blocks WHERE member_id = ?', params: [id] },
        { sql: 'DELETE FROM member_devices WHERE member_id = ?', params: [id] },
        { sql: 'DELETE FROM subscription_quotas WHERE scope = ?', params: [`member:${id}`] },
        { sql: 'DELETE FROM web_sessions WHERE member_id = ?', params: [id] },
        { sql: 'DELETE FROM web_tickets WHERE member_id = ?', params: [id] },
        { sql: 'DELETE FROM integrity_events WHERE member_id = ?', params: [id] },
        { sql: 'DELETE FROM members WHERE id = ?', params: [id] },
      ]);
      try {
        await db.run('DELETE FROM quota_solo_samples WHERE member_id = ?', [id]);
      } catch {
        // Ignore when table not yet created.
      }
      return adminJsonRes({ ok: true, deleted: id });
    }
  }

  if (request.method === 'PATCH' && path === '/api/admin/settings') {
    const body = await readJsonBody(request);
    if (body && body.webhookUrl !== undefined) {
      const check = validateWebhookUrl(body.webhookUrl);
      if (!check.ok) return adminJsonRes({ error: check.error }, 400);
      body.webhookUrl = check.url;
    }
    if (body && body.poolTotalCredits !== undefined) {
      const n = Number(body.poolTotalCredits);
      body.poolTotalCredits = Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
    }
    if (body && body.monthlyPlanCost !== undefined) {
      const n = Number(body.monthlyPlanCost);
      body.monthlyPlanCost = Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : 0;
    }
    if (body && body.boardAccessMode !== undefined) {
      body.boardAccessMode = body.boardAccessMode === 'cli-only' ? 'cli-only' : 'public';
    }
    if (body && body.maskPublicEmail !== undefined) {
      body.maskPublicEmail = Boolean(body.maskPublicEmail);
    }
    if (body && body.maskPublicIp !== undefined) {
      body.maskPublicIp = Boolean(body.maskPublicIp);
    }
    if (body && body.monthlyPlanCurrency !== undefined) {
      const cur = String(body.monthlyPlanCurrency || 'USD').toUpperCase();
      body.monthlyPlanCurrency = ['USD', 'CNY', 'EUR', 'JPY'].includes(cur) ? cur : 'USD';
    }
    if (body && body.syncIntervalSeconds !== undefined) {
      body.syncIntervalSeconds = clampSyncIntervalSeconds(body.syncIntervalSeconds);
    }
    if (body && body.minClientVersion !== undefined) {
      const rawMin = String(body.minClientVersion || '').trim().replace(/^v/i, '');
      if (!rawMin) {
        body.minClientVersion = '';
      } else if (/^\d+\.\d+\.\d+$/.test(rawMin)) {
        body.minClientVersion = rawMin;
      } else {
        return adminJsonRes({ error: 'Invalid minClientVersion format (expected e.g. 0.6.54 or empty).' }, 400);
      }
    }
    if (body && body.overQuotaAction !== undefined) {
      const rawAct = String(body.overQuotaAction || '').trim().toLowerCase();
      if (!['notify', 'auto-lock', 'manual-lock'].includes(rawAct)) {
        return adminJsonRes({ error: 'Invalid overQuotaAction (expected notify, auto-lock, or manual-lock).' }, 400);
      }
      body.overQuotaAction = rawAct;
    }
    const stmts = [];
    for (const [k, v] of Object.entries(body || {})) {
      if (!ALLOWED_SETTINGS_KEYS.has(k)) continue;
      stmts.push({
        sql: `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
              ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
        params: [k, JSON.stringify(v), now],
      });
    }
    await runBatchedWrites(db, stmts);
    const updated = await loadSettings(db, envDefaults);
    return adminJsonRes({ ok: true, settings: updated });
  }

  if (request.method === 'POST' && path === '/api/admin/master-quota') {
    const body = await readJsonBody(request);
    const norm = normalizeSubscriptionQuotaPayload(body, now);
    if (!norm) {
      return adminJsonRes(
        { error: 'At least one valid subscription quota pool (gemini-5h / gemini-weekly / 3p-5h / 3p-weekly) is required.' },
        400,
      );
    }
    const mgr = await db.get(
      "SELECT id, expected_email_hash, email_address, email_hint, name FROM members WHERE role = 'manager' AND active = 1 LIMIT 1",
    );
    const incomingHashRaw = String(body?.emailHash || '').trim().toLowerCase();
    const incomingHash = /^[a-f0-9]{64}$/.test(incomingHashRaw) ? incomingHashRaw : '';
    const mgrHash = String(mgr?.expected_email_hash || '').trim().toLowerCase();
    if (mgrHash && incomingHash && incomingHash !== mgrHash) {
      return adminJsonRes(
        {
          error:
            'Master subscription quota rejected: active account emailHash does not match the board manager bound email.',
          code: 'MASTER_ACCOUNT_MISMATCH',
        },
        409,
      );
    }
    const normWithLabel = {
      ...norm,
      accountLabel: norm.accountLabel || mgr?.email_address || mgr?.email_hint || mgr?.name || '',
    };
    const prevMasterQuota = await loadMasterSubscriptionQuota(db, now);
    await db.run(
      UPSERT_SUBSCRIPTION_QUOTA_SQL,
      buildSubscriptionQuotaParams('master', mgr?.id || null, normWithLabel, now),
    );
    const settings = await loadSettings(db, envDefaults);
    const masterSubscriptionQuota = await loadMasterSubscriptionQuota(db, now);
    await recordPoolChanges(db, prevMasterQuota, masterSubscriptionQuota);
    await maybeAlertLowMasterQuota({ db, masterQuota: masterSubscriptionQuota, settings, now, fetchFn });
    if (masterSubscriptionQuota?.configured) {
      const todayBoard = await buildBoardPayload(db, { period: 'today', envDefaults, now });
      await reportQuotaChange({ db, board: todayBoard, prevMasterQuota, settings, now, fetchFn });
      if (todayBoard.summary.quotaMode === 'subscription') {
        const dayWin = getPeriodWindow('today', { now, timezoneOffsetMin: settings.timezoneOffsetMin });
        const weekWin = getPeriodWindow('7d', { now, timezoneOffsetMin: settings.timezoneOffsetMin });
        await maybeAlertMemberQuotaThresholds({
          db,
          todayBoard,
          targetMembers: todayBoard.members || [],
          settings,
          dateKey: dayWin.dateKey,
          weekKey: weekWin.dateKey,
          now,
          fetchFn,
        });
      }
    }
    return adminJsonRes({ ok: true, masterSubscriptionQuota });
  }

  if (request.method === 'DELETE' && path === '/api/admin/master-quota') {
    await runBatchedWrites(db, [{ sql: 'DELETE FROM subscription_quotas' }, { sql: 'DELETE FROM quota_pool_changes' }]);
    try {
      await db.run('DELETE FROM quota_solo_baselines');
    } catch {
      // Ignore when table not yet created.
    }
    const masterSubscriptionQuota = await loadMasterSubscriptionQuota(db, now);
    return adminJsonRes({ ok: true, masterSubscriptionQuota });
  }

  if (request.method === 'POST' && path === '/api/admin/credits') {
    const body = await readJsonBody(request);
    const balance = Number(body.balance);
    if (!Number.isFinite(balance) || balance < 0) {
      return adminJsonRes({ error: 'Valid non-negative balance is required.' }, 400);
    }
    const note = String(body.note || '').trim().slice(0, 120);
    const id = randomId('crd');
    await db.run(
      'INSERT INTO credit_snapshots (id, balance, note, recorded_at) VALUES (?, ?, ?, ?)',
      [id, balance, note, now],
    );

    const settings = await loadSettings(db, envDefaults);
    const members = await db.all(
      'SELECT id, name, active, last_seen_at, expected_email_hash, last_account_status FROM members WHERE active = 1',
    );
    const reconciliation = await computeCreditsReconciliation(db, members, settings);

    if (reconciliation.unattributedWarning) {
      const offlineStr = reconciliation.offlineDuringWindow.map((x) => x.name).join(', ') || '无';
      const zeroOnlineStr = (reconciliation.zeroReportedOnlineDuringWindow || []).map((x) => x.name).join(', ') || '无';
      await sendDedupedAlert({
        db,
        alertKey: `credits:unattributed:${id}`,
        kind: 'credits.unattributed',
        title: `[${settings.boardTitle}] 共享 AI Credits 对账异常`,
        message: `共享池减少 ${reconciliation.deltaCredits} Credits（约 $${reconciliation.expectedUsdFromDrop.toFixed(2)}），同窗口全员仅上报 $${reconciliation.reportedUsd.toFixed(2)}。期间离线：${offlineStr}；期间在线但 0 上报：${zeroOnlineStr}`,
        settings,
        payload: { snapshotId: id, reconciliation },
        now,
        fetchFn,
      });
    }

    return adminJsonRes({ ok: true, id, balance, note, recordedAt: now, reconciliation }, 201);
  }

  const creditDeleteMatch = path.match(/^\/api\/admin\/credits\/([^/]+)$/);
  if (request.method === 'DELETE' && creditDeleteMatch) {
    const id = safeDecodeURIComponent(creditDeleteMatch[1]);
    await db.run('DELETE FROM credit_snapshots WHERE id = ?', [id]);
    return adminJsonRes({ ok: true, deleted: id });
  }

  if (request.method === 'POST' && path === '/api/admin/check-offline') {
    const report = await checkOfflineMembersAndAlert(db, { envDefaults, now, fetchFn });
    return adminJsonRes({ ok: true, ...report });
  }

  const integrityDeleteMatch = path.match(/^\/api\/admin\/integrity\/([^/]+)$/);
  if (request.method === 'DELETE' && integrityDeleteMatch) {
    const id = safeDecodeURIComponent(integrityDeleteMatch[1]);
    await db.run('DELETE FROM integrity_events WHERE id = ?', [id]);
    return adminJsonRes({ ok: true, deleted: id });
  }

  if (request.method === 'POST' && path === '/api/admin/integrity/clear') {
    await db.run('DELETE FROM integrity_events');
    try {
      await db.run('DELETE FROM quota_drop_snapshots');
    } catch {
      // Ignore when table not yet created.
    }
    try {
      await db.run('DELETE FROM quota_solo_samples');
      await db.run('DELETE FROM quota_solo_baselines');
    } catch {
      // Ignore when table not yet created.
    }
    return adminJsonRes({ ok: true, cleared: true });
  }

  if (request.method === 'POST' && path === '/api/admin/pricing-sync') {
    const body = await readJsonBody(request);
    const source = ['auto', 'models.dev', 'litellm'].includes(body?.source) ? body.source : 'auto';
    const res = await syncServerPricingCache(db, { source, force: true, now, fetchFn });
    return adminJsonRes(res, res.ok ? 200 : 502);
  }

  if (request.method === 'POST' && path === '/api/admin/webhook-test') {
    const settings = await loadSettings(db, envDefaults);
    const res = await dispatchWebhook({
      url: settings.webhookUrl,
      webhookType: settings.webhookType,
      title: `[${settings.boardTitle}] Webhook 测试通知`,
      message: 'agy-family 群告警通道配置成功！',
      payload: { kind: 'webhook.test' },
      fetchFn,
    });
    return adminJsonRes(res);
  }

  return null;
}
