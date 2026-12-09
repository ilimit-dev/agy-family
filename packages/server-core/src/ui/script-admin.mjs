// Admin console API client, invite sheet, member/quota/pricing/integrity management handlers.

export const SCRIPT_ADMIN = `// Admin API helpers
async function adminReq(path, opts = {}) {
  const hdrs = { 'Content-Type': 'application/json', 'X-Requested-With': 'agy-family', ...(opts.headers || {}) };
  if (adminKey) hdrs['X-Admin-Key'] = adminKey;
  const res = await fetch(path, {
    credentials: 'same-origin',
    ...opts,
    redirect: 'error',
    headers: hdrs,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || 'HTTP ' + res.status);
  return json;
}

function showInvite(uri, name) {
  latestInviteUri = uri;
  const cliOneLiner = 'npm i -g agy-family && agy-family join "' + uri + '"';
  const box = document.getElementById('newInviteOut');
  box.style.display = 'block';
  box.innerHTML =
    '<div style="margin-bottom:6px;color:var(--ink);font-family:var(--font-sans);font-weight:600">' + esc(name) + ' — ' +
    (lang === 'zh' ? '专属接入命令（仅显示一次 · 桌面 IDE 与 CLI 通用）' : 'Personal 1-line setup (shown once · IDE & CLI)') + '</div>' +
    '<div id="inviteUriText" style="color:var(--body)">' + esc(cliOneLiner) + '</div>' +
    '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:10px">' +
      '<button class="btn btn-sm btn-primary" id="copyCliCmdBtn">' + esc(lang === 'zh' ? '复制一行接入命令 (IDE + CLI)' : 'Copy 1-line setup (IDE + CLI)') + '</button>' +
      '<button class="btn btn-sm" id="copyInviteBtn">' + esc(t('copyInvite')) + '</button>' +
    '</div>';
  const bindCopyBtn = (btnId, textToCopy, toastMsg) => {
    const btn = document.getElementById(btnId);
    if (!btn) return;
    const origLabel = btn.textContent;
    btn.addEventListener('click', async () => {
      try {
        await copyText(textToCopy);
        btn.textContent = '✓ ' + t('copied');
        showToast(toastMsg, 'ok');
        setTimeout(() => {
          if (btn.isConnected) btn.textContent = origLabel;
        }, 2200);
      } catch {
        const uriEl = document.getElementById('inviteUriText');
        if (uriEl && window.getSelection) {
          const range = document.createRange();
          range.selectNodeContents(uriEl);
          const sel = window.getSelection();
          sel.removeAllRanges();
          sel.addRange(range);
        }
        showToast(lang === 'zh' ? '已自动全选，请按 Cmd+C / Ctrl+C 复制' : 'Selected — press Cmd+C / Ctrl+C to copy', 'err');
      }
    });
  };
  bindCopyBtn(
    'copyCliCmdBtn',
    cliOneLiner,
    lang === 'zh' ? '已复制一行接入命令到剪贴板' : 'Copied 1-line setup command',
  );
  bindCopyBtn(
    'copyInviteBtn',
    latestInviteUri,
    lang === 'zh' ? '已复制专属邀请码到剪贴板' : 'Copied invite URI',
  );
}

function setAdminUnlockedState(unlocked) {
  const modal = document.getElementById('adminModal');
  if (modal) modal.classList.toggle('is-locked', !unlocked);
  const authBox = document.getElementById('adminAuthBox');
  const contentBox = document.getElementById('adminContent');
  const lockBtn = document.getElementById('adminLockBtn');
  if (authBox) authBox.style.display = unlocked ? 'none' : 'block';
  if (contentBox) contentBox.style.display = unlocked ? 'block' : 'none';
  if (lockBtn) lockBtn.style.display = unlocked ? 'inline-flex' : 'none';
}

async function loadAdmin() {
  const authBox = document.getElementById('adminAuthBox');
  const contentBox = document.getElementById('adminContent');
  const loadBox = document.getElementById('adminLoadingBox');
  const loadTxt = document.getElementById('adminLoadingText');
  const showLoader = contentBox && contentBox.style.display === 'none';
  if (showLoader && loadBox) {
    if (loadTxt) loadTxt.textContent = lang === 'zh' ? '正在加载家庭组管理数据...' : 'Loading family console...';
    if (authBox) authBox.style.display = 'none';
    loadBox.classList.add('show');
  }
  let data;
  try {
    data = await adminReq('/api/admin/overview');
  } catch (err) {
    if (loadBox) loadBox.classList.remove('show');
    if (showLoader) setAdminUnlockedState(false);
    throw err;
  }
  if (loadBox) loadBox.classList.remove('show');
  setAdminUnlockedState(true);
  updateAdminHeaderTitle();

  document.getElementById('setBoardTitle').value = data.settings.boardTitle || '';
  const oqaSel = document.getElementById('setOverQuotaAction');
  if (oqaSel) oqaSel.value = ['auto-lock', 'manual-lock', 'notify'].includes(data.settings.overQuotaAction) ? data.settings.overQuotaAction : 'notify';
  const amSel = document.getElementById('setAccessMode');
  if (amSel) amSel.value = data.settings.boardAccessMode === 'cli-only' ? 'cli-only' : 'public';
  const meSel = document.getElementById('setMaskEmail');
  if (meSel) meSel.value = data.settings.maskPublicEmail ? 'true' : 'false';
  const miSel = document.getElementById('setMaskIp');
  if (miSel) miSel.value = data.settings.maskPublicIp ? 'true' : 'false';
  document.getElementById('setWarnPct').value = data.settings.warnPct ?? 80;
  document.getElementById('setOfflineHrs').value = data.settings.offlineAlertHours ?? 48;
  const syncIntervalInput = document.getElementById('setSyncInterval');
  if (syncIntervalInput) syncIntervalInput.value = data.settings.syncIntervalSeconds ?? 180;
  const tzSel = document.getElementById('setTimezone');
  const tzVal = String(data.settings.timezoneOffsetMin ?? 480);
  if (!Array.from(tzSel.options).some((o) => o.value === tzVal)) {
    const opt = document.createElement('option');
    opt.value = tzVal;
    opt.textContent = 'UTC' + (Number(tzVal) >= 0 ? '+' : '') + (Number(tzVal) / 60);
    tzSel.appendChild(opt);
  }
  tzSel.value = tzVal;
  document.getElementById('setViewKey').value = data.settings.boardViewKey || '';
  const minVerInput = document.getElementById('setMinClientVer');
  if (minVerInput) minVerInput.value = data.settings.minClientVersion || '';
  document.getElementById('setWebhookType').value = data.settings.webhookType || 'auto';
  document.getElementById('setWebhookUrl').value = data.settings.webhookUrl || '';
  const pc = data.settings.pricingCache;
  const pcEl = document.getElementById('pricingCacheStatus');
  if (pcEl) {
    const cnt = pc && pc.rates ? Object.keys(pc.rates).length : 0;
    pcEl.textContent = cnt > 0
      ? (lang === 'zh'
          ? '当前源：' + (pc.source || 'models.dev') + ' · 已缓存 ' + cnt + ' 个模型 · 更新于 ' + fmtAgo(pc.fetchedAt)
          : 'Source: ' + (pc.source || 'models.dev') + ' · ' + cnt + ' models · ' + fmtAgo(pc.fetchedAt))
      : (lang === 'zh' ? '当前源：内置校准表（点右侧按钮可立即同步 models.dev）' : 'Source: built-in calibrated table');
  }
  if (pendingAdminTab) {
    activateAdminTab(pendingAdminTab);
    pendingAdminTab = '';
  }

  adminMembersCache = data.members || [];
  adminPricingTable = data.pricingTable || [];
  adminCustomPricing = (data.settings.customPricing && typeof data.settings.customPricing === 'object') ? { ...data.settings.customPricing } : {};
  adminServerVersion = data.serverVersion || '';
  if (document.getElementById('pricingEditorBox')?.classList.contains('open')) {
    renderPricingEditor();
  }

  // Auto-select the next unused palette color for the "Add member" form
  const memberPalette = ['#f54e00', '#1f8a65', '#3b7dd8', '#8b5cf6', '#c08532', '#cf2d56'];
  const usedColorSet = new Set(adminMembersCache.map((m) => String(m.color || '').toLowerCase()));
  const nextAutoColor = memberPalette.find((c) => !usedColorSet.has(c)) || memberPalette[adminMembersCache.length % memberPalette.length];
  const colorInputEl = document.getElementById('newMemberColor');
  if (colorInputEl) {
    colorInputEl.value = nextAutoColor;
    syncColorPresetRing(nextAutoColor);
  }
  const maxMembers = data.maxMembers || 6;
  const seatsHint = document.getElementById('memberSeatsHint');
  if (seatsHint) {
    seatsHint.textContent = adminMembersCache.length + ' / ' + maxMembers + (lang === 'zh' ? ' 席位' : ' seats');
  }
  const activeAdminMembers = adminMembersCache.filter((m) => m.active);
  const pinnedMembers = activeAdminMembers.filter((m) => m.quota_pct != null && Number(m.quota_pct) > 0);
  const autoMembers = activeAdminMembers.filter((m) => m.quota_pct == null || Number(m.quota_pct) <= 0);
  const pinnedSum = Math.round(pinnedMembers.reduce((s, m) => s + (Number(m.quota_pct) || 0), 0) * 10) / 10;
  const remPct = Math.round(Math.max(0, 100 - pinnedSum) * 10) / 10;
  const allocHint = document.getElementById('quotaAllocHint');
  if (allocHint) {
    allocHint.style.color = pinnedSum > 100 ? 'var(--warn)' : 'var(--muted)';
    if (!activeAdminMembers.length) {
      allocHint.textContent = '';
    } else if (pinnedSum <= 0) {
      const eq = Math.round((100 / activeAdminMembers.length) * 10) / 10;
      allocHint.textContent = lang === 'zh'
        ? '总额 100% · 自动均分 (' + eq + '%/人)'
        : '100% total · auto-equal (' + eq + '% each)';
    } else if (pinnedSum > 100) {
      allocHint.textContent = lang === 'zh'
        ? '已指定 ' + pinnedSum + '%（超 100%，自动按比例归一化至 100%）'
        : pinnedSum + '% pinned (>100%, auto-normalized to 100%)';
    } else if (autoMembers.length > 0) {
      const autoEach = Math.round((remPct / autoMembers.length) * 10) / 10;
      allocHint.textContent = lang === 'zh'
        ? '已指定 ' + pinnedSum + '%，其余 ' + autoMembers.length + ' 人自动继承剩余 ' + remPct + '% (' + autoEach + '%/人)'
        : pinnedSum + '% pinned; ' + autoMembers.length + ' unassigned auto-inherit ' + remPct + '% (' + autoEach + '% each)';
    } else {
      allocHint.textContent = lang === 'zh'
        ? '已手动分配 ' + pinnedSum + '% / 100%'
        : pinnedSum + '% / 100% pinned';
    }
  }
  const createBtn = document.getElementById('createMemberBtn');
  if (createBtn) {
    const isFull = adminMembersCache.length >= maxMembers;
    createBtn.dataset.seatFull = isFull ? '1' : '0';
    createBtn.disabled = isFull;
  }
  const hasManager = adminMembersCache.some((m) => m.role === 'manager');
  const newRoleSel = document.getElementById('newMemberRole');
  if (newRoleSel && !hasManager) newRoleSel.value = 'manager';
  else if (newRoleSel) newRoleSel.value = 'member';

  const list = document.getElementById('adminMemberList');
  if (!adminMembersCache.length) {
    list.innerHTML = '<div style="color:var(--muted);font-size:12px">' + (lang === 'zh' ? '暂无家庭成员' : 'No family members yet') + '</div>';
  } else {
    list.innerHTML = adminMembersCache.map((m) => {
      const paused = !m.active;
      const isMgr = m.role === 'manager';
      const effPct = m.effective_quota_pct ?? (m.quota_pct ?? 0);
      const qHint = m.active
        ? (lang === 'zh'
            ? '份额 ' + effPct + '%' + (m.is_auto_quota ? ' (均分)' : ' (指定)')
            : 'Quota ' + effPct + '%' + (m.is_auto_quota ? ' (eq)' : ' (pin)'))
        : '';
      const adminEmail = m.email_address || m.email_hint || '';
      const emailInfo = adminEmail ? ' · ' + adminEmail : '';
      const cliVer = m.last_client_version ? String(m.last_client_version) : '';
      const verTag = cliVer
        ? ' ' + renderClientVersionTag(m.last_client_kind, cliVer, adminServerVersion)
        : '';
      const acctAdminTag = m.account_status === 'verified'
        ? ' <span class="ntag ntag-good">' + esc(t('acctVerified')) + '</span>'
        : m.account_status === 'mismatch'
          ? ' <span class="ntag ntag-warn">' + esc(t('acctMismatch')) + '</span>'
          : m.account_status === 'unknown'
            ? ' <span class="ntag ntag-gray">' + esc(t('acctPending')) + '</span>'
            : '';
      const editEmailPh = adminEmail
        ? (lang === 'zh'
            ? '已绑 ' + adminEmail + '（填新邮箱更换，填 - 解绑，留空不变）'
            : 'Bound ' + adminEmail + ' (new email to replace, "-" to unbind)')
        : (lang === 'zh' ? '如：alice@gmail.com（默认看板展示，可设遮挡）' : 'e.g. alice@gmail.com');
      const devs = Array.isArray(m.devices) ? m.devices : [];
      const distinctIps = new Set(devs.map((dv) => dv.lastIp).filter((ip) => ip && ip !== 'local'));
      const multiDevTag = devs.length >= 2
        ? ' <span class="ntag ' + (distinctIps.size >= 2 ? 'ntag-warn' : 'ntag-gray') + '">' + devs.length + (lang === 'zh' ? ' 台设备' : ' dev') + (distinctIps.size >= 2 ? (lang === 'zh' ? ' · 多IP' : ' · multi-IP') : '') + '</span>'
        : '';
      const devListHtml = devs.length
        ? '<div class="admin-dev-list">' + devs.map((dv) => {
            const shortId = '#' + String(dv.deviceId || '').slice(-4);
            const plat = dv.platform || (dv.clientKind === 'extension' ? 'IDE' : 'CLI');
            const ver = dv.clientVersion ? ' v' + dv.clientVersion : '';
            const geo = dv.lastCountry ? (dv.lastCity ? dv.lastCountry + ' · ' + dv.lastCity : dv.lastCountry) : '';
            const ipTxt = dv.lastIp || '—';
            return '<div class="admin-dev-row mono">' +
              '<span style="min-width:0;word-break:break-word">' +
                '<span style="color:var(--muted)">' + esc(shortId) + '</span> · ' +
                esc(plat + ver) + ' · ' +
                '<span class="admin-dev-ip">' + esc(ipTxt) + '</span>' +
                (geo ? ' <span style="color:var(--muted)">(' + esc(geo) + ')</span>' : '') +
              '</span>' +
              '<span style="color:var(--muted);flex-shrink:0;margin-left:auto">' + esc(fmtAgo(dv.lastSeenAt)) + '</span>' +
            '</div>';
          }).join('') + '</div>'
        : '';

      const lockInfo = m.lock || { locked: false, source: 'none', mode: 'auto', rawMode: 'auto', reason: '' };
      const isLockedNow = Boolean(lockInfo.locked);
      const lockAdminTag = isLockedNow
        ? ' <span class="ntag ntag-over" title="' + esc(lockInfo.reason || (lockInfo.source === 'manual' ? (lang === 'zh' ? '管理员手动锁定' : 'Manually locked') : (lang === 'zh' ? '超额自动锁定' : 'Auto-locked'))) + '">' + esc(lockInfo.source === 'manual' ? t('lockedTag') : t('autoLockedTag')) + '</span>'
        : lockInfo.mode === 'unlocked'
          ? ' <span class="ntag ntag-good">' + esc(t('exemptTag')) + '</span>'
          : '';
      const curLockMode = lockInfo.rawMode || m.lock_mode || 'auto';
      const curLockReason = m.lock_reason || '';
      const lockActionBtn = !isMgr
        ? (isLockedNow
            ? '<button class="btn btn-sm" data-act="unlock" data-id="' + esc(m.id) + '" data-lock-src="' + esc(lockInfo.source || 'manual') + '" data-lock-until="' + esc(String(Number(lockInfo.until) || 0)) + '">' + esc(t('unlockMember')) + '</button>'
            : '<button class="btn btn-sm" data-act="lock" data-id="' + esc(m.id) + '">' + esc(t('lockMember')) + '</button>')
        : '';

      return '<div class="member-admin-card" data-mid="' + esc(m.id) + '">' +
        '<div class="member-admin-row">' +
          '<div class="member-admin-info">' +
            '<div class="member-admin-name-row">' +
              '<span class="dot" style="background:' + esc(m.color) + '"></span>' +
              '<strong style="font-weight:600">' + esc(m.name) + '</strong>' +
              (isMgr ? '<span class="ntag ntag-gray">' + esc(t('roleManagerShort')) + '</span>' : '') +
              lockAdminTag +
              acctAdminTag +
              verTag +
              multiDevTag +
              (paused ? '<span class="ntag ntag-warn">' + esc(t('pausedTag')) + '</span>' : '') +
            '</div>' +
            '<div class="member-admin-meta mono">' + esc(fmtAgo(m.last_seen_at)) + (qHint ? ' · ' + esc(qHint) : '') + esc(emailInfo) + (curLockReason ? ' · ' + esc(curLockReason) : '') + '</div>' +
          '</div>' +
          '<div class="member-admin-actions">' +
            lockActionBtn +
            '<button class="btn btn-sm" data-act="edit" data-id="' + esc(m.id) + '">' + esc(t('edit')) + '</button>' +
            '<button class="btn btn-sm" data-act="toggle" data-id="' + esc(m.id) + '" data-active="' + (m.active ? '1' : '0') + '">' + esc(paused ? t('resume') : t('pause')) + '</button>' +
            '<button class="btn btn-sm" data-act="rotate" data-id="' + esc(m.id) + '">' + esc(t('rotate')) + '</button>' +
            '<button class="btn btn-sm btn-danger" data-act="delete" data-id="' + esc(m.id) + '">' + esc(t('del')) + '</button>' +
          '</div>' +
        '</div>' +
        renderVersionReports(m.versionReports) + devListHtml +
        '<div class="member-edit-form" id="edit-form-' + esc(m.id) + '">' +
          '<div class="row-2">' +
            '<div class="field"><label>' + esc(t('name')) + '</label><input data-f="name" value="' + esc(m.name) + '" /></div>' +
            '<div class="field"><label>' + esc(t('roleLbl')) + '</label><select data-f="role"><option value="member"' + (!isMgr ? ' selected' : '') + '>' + esc(t('roleMember')) + '</option><option value="manager"' + (isMgr ? ' selected' : '') + '>' + esc(t('roleManager')) + '</option></select></div>' +
          '</div>' +
          '<div class="row-2">' +
            '<div class="field"><label>' + esc(t('quotaPctLbl')) + '</label><input data-f="quotaPct" class="mono" type="number" min="1" max="100" step="0.5" placeholder="' + esc(lang === 'zh' ? '留空 = 自动均分剩余份额' : 'Blank = auto-equal split') + '" value="' + (m.quota_pct ?? '') + '" /></div>' +
            '<div class="field"><label>' + esc(t('color')) + '</label><input data-f="color" type="color" value="' + esc(m.color || '#f54e00') + '" style="height:34px;padding:3px" /></div>' +
          '</div>' +
          '<div class="row-2">' +
            '<div class="field"><label>' + esc(t('lockModeLbl')) + '</label><select data-f="lockMode"><option value="auto"' + (curLockMode === 'auto' ? ' selected' : '') + '>' + esc(lang === 'zh' ? '跟随全局策略（默认）' : 'Follow group policy') + '</option><option value="locked"' + (curLockMode === 'locked' ? ' selected' : '') + '>' + esc(lang === 'zh' ? '手动锁定（客户端拦截）' : 'Manual lock (block client)') + '</option><option value="unlocked"' + (curLockMode === 'unlocked' ? ' selected' : '') + '>' + esc(lang === 'zh' ? '豁免自动锁（允许继续用）' : 'Exempt from auto-lock') + '</option></select></div>' +
            '<div class="field"><label>' + esc(t('lockReasonLbl')) + '</label><input data-f="lockReason" maxlength="160" placeholder="' + esc(lang === 'zh' ? '如：本周已超额，周日重置后恢复' : 'e.g. Over weekly share until Sunday reset') + '" value="' + esc(curLockReason) + '" /></div>' +
          '</div>' +
          '<div class="field"><label>' + esc(t('emailLbl')) + '</label><input data-f="email" class="mono" autocomplete="off" placeholder="' + esc(editEmailPh) + '" value="" /></div>' +
          '<div style="display:flex;gap:6px;align-items:center">' +
            '<button class="btn btn-sm btn-primary" data-act="save-edit" data-id="' + esc(m.id) + '">' + esc(t('saveMember')) + '</button>' +
            '<button class="btn btn-sm" data-act="cancel-edit" data-id="' + esc(m.id) + '">' + esc(t('cancel')) + '</button>' +
            '<span data-edit-err="' + esc(m.id) + '" style="font-size:11.5px;color:var(--danger)"></span>' +
          '</div>' +
        '</div>' +
      '</div>';
    }).join('');
  }

  // Master Subscription Quota panel
  const mq = data.masterSubscriptionQuota || null;
  const mqView = document.getElementById('adminMasterQuotaView');
  const clearMqBtn = document.getElementById('clearMasterQuotaBtn');
  if (clearMqBtn) clearMqBtn.style.display = mq && mq.configured ? 'inline-flex' : 'none';
  if (mqView) {
    if (!mq || !mq.configured) {
      mqView.innerHTML =
        '<div style="padding:12px;border-radius:var(--r-md);background:var(--canvas-soft);border:1px dashed var(--hairline-strong);font-size:12px;color:var(--muted);margin-bottom:12px">' +
          (lang === 'zh'
            ? '尚未收到订阅额度快照。主号或任一已核验成员同步一次后会自动显示，或运行下方命令立即刷新。'
            : 'No subscription quota synced yet. It appears automatically after any verified member syncs, or run the command below to refresh now.') +
        '</div>';
    } else {
      const g = mq.gemini || {};
      const tp = mq.thirdParty || {};
      const gaugeCard = (title, pct, resetAt, resetMs) => {
        const hasVal = pct !== null && pct !== undefined;
        const cls = mqHealthCls(pct);
        const cd = fmtResetCountdown(resetMs);
        const resetTxt = cd
          ? (lang === 'zh' ? cd + ' 后重置' : 'resets in ' + cd)
          : (hasVal ? (lang === 'zh' ? '满额待触发' : 'Full / ready') : '—');
        const tip = resetAt ? new Date(resetAt).toLocaleString() : '';
        return '<div class="mq-gauge-card" title="' + esc(tip) + '">' +
          '<div class="mq-gauge-head"><span>' + esc(title) + '</span><span class="mono">' + esc(resetTxt) + '</span></div>' +
          '<div class="mq-gauge-val mono ' + cls + '">' + (hasVal ? esc(pct + '%') : '—') + '</div>' +
          '<div class="mq-track" style="height:5px"><div class="mq-fill ' + cls + '" style="width:' + (hasVal ? Math.max(0, Math.min(100, Number(pct))) : 0) + '%"></div></div>' +
        '</div>';
      };
      const contribNames = Array.isArray(mq.contributors) ? mq.contributors.map((c) => c.name).filter(Boolean) : [];
      const contribTag =
        mq.syncMode === 'collaborative' && contribNames.length
          ? '<span class="ntag ntag-good">' + esc((lang === 'zh' ? '成员协同：' : 'Via members: ') + contribNames.join(' / ')) + '</span>'
          : mq.syncMode === 'reconciled' && contribNames.length > 1
            ? '<span class="ntag ntag-good">' + esc((lang === 'zh' ? '多源综合校准：' : 'Reconciled: ') + contribNames.join(' + ')) + '</span>'
            : '';
      mqView.innerHTML =
        '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;font-size:12px;flex-wrap:wrap">' +
          '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">' +
            (mq.planTier ? '<span class="mq-tier-pill">' + esc(mq.planTier) + '</span>' : '') +
            (mq.accountLabel ? '<span class="mono" style="color:var(--ink);font-weight:500">' + esc(mq.accountLabel) + '</span>' : '') +
            contribTag +
          '</div>' +
          '<span class="mono" style="font-size:11px;color:' + (mq.stale ? 'var(--warn)' : 'var(--muted)') + '">' +
            esc((mq.source || 'sync') + ' · ' + fmtAgo(mq.observedAt || mq.updatedAt)) +
          '</span>' +
        '</div>' +
        '<div class="mq-admin-grid">' +
          gaugeCard('Gemini · 5h', g.fiveHourPct, g.fiveHourResetAt, g.fiveHourResetInMs) +
          gaugeCard(lang === 'zh' ? 'Gemini · 每周' : 'Gemini · Weekly', g.weeklyPct, g.weeklyResetAt, g.weeklyResetInMs) +
          gaugeCard('Claude · 5h', tp.fiveHourPct, tp.fiveHourResetAt, tp.fiveHourResetInMs) +
          gaugeCard(lang === 'zh' ? 'Claude · 每周' : 'Claude · Weekly', tp.weeklyPct, tp.weeklyResetAt, tp.weeklyResetInMs) +
        '</div>';
    }
  }
  syncCustomSelects(document.getElementById('adminOverlay') || document);

  // Live attribution & sync health diagnostics (pinpoints suspects directly inside Audit tab)
  const diagEl = document.getElementById('adminAuditDiag');
  const diag = data.auditDiagnostics || null;
  if (diagEl) {
    if (!diag || (!diag.pools?.length && !diag.members?.length)) {
      diagEl.innerHTML = '';
    } else {
      const headStatus = diag.hasGapWarning
        ? '<span class="ntag ntag-over">' + esc(lang === 'zh' ? '存在未归因缺口' : 'Unattributed gap') + '</span>'
        : diag.suspectCount > 0
          ? '<span class="ntag ntag-warn">' + esc(lang === 'zh' ? diag.suspectCount + ' 人需留意' : diag.suspectCount + ' to watch') + '</span>'
          : '<span class="ntag ntag-good">' + esc(lang === 'zh' ? '全员同步健康' : 'All healthy') + '</span>';
      const poolHtml = (diag.pools || []).length
        ? '<div class="audit-pool-row">' + diag.pools.map((p) => {
            const lbl = lang === 'zh' ? p.labelZh : p.labelEn;
            const txt = lang === 'zh'
              ? lbl + ' 已用 ' + p.consumedPct + '% · 全组已报 $' + Number(p.reportedUsd || 0).toFixed(2) + (p.gapWarning ? '（缺口异常）' : '')
              : lbl + ' used ' + p.consumedPct + '% · reported $' + Number(p.reportedUsd || 0).toFixed(2) + (p.gapWarning ? ' (gap!)' : '');
            return '<span class="audit-pool-chip mono' + (p.gapWarning ? ' is-gap' : '') + '">' + esc(txt) + '</span>';
          }).join('') + '</div>'
        : '';
      const dropCorr = diag.dropCorrelation || null;
      const corrHtml = dropCorr && dropCorr.totalSnapshots > 0
        ? '<div class="audit-pool-row" style="margin-top:4px">' +
            '<span class="audit-pool-chip mono' + (dropCorr.totalSnapshots >= 2 ? ' is-gap' : '') + '">' +
              esc(lang === 'zh'
                ? '近 ' + dropCorr.windowDays + ' 天跨时段掉额交集：累计 ' + dropCorr.totalSnapshots + ' 次未归因掉额快照'
                : dropCorr.windowDays + 'd drop correlation: ' + dropCorr.totalSnapshots + ' unattributed drop snapshot(s)') +
            '</span>' +
          '</div>'
        : '';
      const soloAudit = diag.soloRateAudit || null;
      const soloPoolParts = [];
      if (soloAudit?.pools?.gemini?.samples) {
        soloPoolParts.push('Gemini $' + Number(soloAudit.pools.gemini.medianUsdPerPct || 0).toFixed(2) + '/1%');
      }
      if (soloAudit?.pools?.thirdParty?.samples) {
        soloPoolParts.push('Claude $' + Number(soloAudit.pools.thirdParty.medianUsdPerPct || 0).toFixed(2) + '/1%');
      }
      const soloHtml = soloAudit && soloAudit.totalSamples > 0
        ? '<div class="audit-pool-row" style="margin-top:4px">' +
            '<span class="audit-pool-chip mono' + (soloAudit.flaggedCount > 0 ? ' is-gap' : '') + '">' +
              esc(lang === 'zh'
                ? '近 ' + soloAudit.windowDays + ' 天单人掉额换算样本：共 ' + soloAudit.totalSamples + ' 次' + (soloPoolParts.length ? '（' + soloPoolParts.join(' · ') + '）' : '')
                : soloAudit.windowDays + 'd solo-rate baseline: ' + soloAudit.totalSamples + ' sample(s)' + (soloPoolParts.length ? ' (' + soloPoolParts.join(' · ') + ')' : '')) +
            '</span>' +
          '</div>'
        : '';
      const memHtml = (diag.members || []).length
        ? '<div class="audit-member-grid">' + diag.members.map((m) => {
            const isSuspect = m.riskScore > 0;
            const badgeCls = m.status === 'alert' ? 'ntag-over' : isSuspect ? 'ntag-warn' : 'ntag-good';
            const badgeTxt = lang === 'zh' ? m.statusLabelZh : m.statusLabelEn;
            const reasonTxt = lang === 'zh' ? m.reasonZh : m.reasonEn;
            const metaTxt = (m.clientVersion ? 'v' + m.clientVersion + ' · ' : '') + (m.lastSeenAt ? fmtAgo(m.lastSeenAt) : (lang === 'zh' ? '从未同步' : 'never'));
            const corrPill = (Number(m.dropTotal) > 0 && Number(m.dropHits) > 0)
              ? '<span class="ntag ' + (m.dropCorrelationPct >= 60 && m.dropHits >= 2 ? 'ntag-over' : 'ntag-warn') + ' mono" title="' +
                  esc(lang === 'zh'
                    ? '近14天未归因掉额期间：切号 ' + (m.dropBreakdown?.mismatch || 0) + ' · 0上报 ' + (m.dropBreakdown?.ghost || 0) + ' · 离线 ' + (m.dropBreakdown?.offline || 0)
                    : 'During 14d drops: mismatch ' + (m.dropBreakdown?.mismatch || 0) + ', ghost ' + (m.dropBreakdown?.ghost || 0) + ', offline ' + (m.dropBreakdown?.offline || 0)) +
                '">' + esc((lang === 'zh' ? '掉额重合 ' : 'Overlap ') + m.dropHits + '/' + m.dropTotal + ' (' + m.dropCorrelationPct + '%)') + '</span>'
              : '';
            const sr = m.soloRate || null;
            const soloPill = sr && sr.samples >= 2 && sr.peerUsdPerPct > 0
              ? '<span class="ntag ' + (sr.flagged ? (sr.severity === 'high' ? 'ntag-over' : 'ntag-warn') : 'ntag-good') + ' mono" title="' +
                  esc(lang === 'zh'
                    ? (sr.pool === 'gemini' ? 'Gemini 池' : 'Claude 池') + '单人掉额换算：中位 $' + Number(sr.usdPerPct).toFixed(2) + '/1% vs 同组基准 $' + Number(sr.peerUsdPerPct).toFixed(2) + '/1%（' + sr.samples + ' 次样本，累计 -' + sr.dropPctTotal + '%）'
                    : (sr.pool === 'gemini' ? 'Gemini' : 'Claude') + ' solo rate: $' + Number(sr.usdPerPct).toFixed(2) + '/1% vs peer $' + Number(sr.peerUsdPerPct).toFixed(2) + '/1% (' + sr.samples + ' samples, -' + sr.dropPctTotal + '%)') +
                '">' + esc((sr.flagged ? (lang === 'zh' ? '换算偏低 ' : 'Low rate ') : (lang === 'zh' ? '单人 ' : 'Solo ')) + '$' + Number(sr.usdPerPct).toFixed(2) + '/1% (' + Number(sr.ratio || 0).toFixed(2) + '× · ' + sr.samples + (lang === 'zh' ? '次)' : ')')) + '</span>'
              : '';
            return '<div class="audit-member-row' + (isSuspect ? ' is-suspect' : '') + '">' +
              '<div style="min-width:0;flex:1">' +
                '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">' +
                  '<strong style="color:var(--ink)">' + esc(m.name) + '</strong>' +
                  '<span class="ntag ' + badgeCls + '">' + esc(badgeTxt) + '</span>' +
                  corrPill +
                  soloPill +
                  '<span class="mono" style="font-size:10.5px;color:var(--muted)">' + esc(metaTxt) + '</span>' +
                '</div>' +
                '<div style="font-size:11px;color:var(--body);margin-top:2px">' + esc(reasonTxt) + '</div>' +
              '</div>' +
              '<div class="mono" style="font-weight:600;color:var(--ink);flex-shrink:0">$' + Number(m.cycleUsd || 0).toFixed(2) + '</div>' +
            '</div>';
          }).join('') + '</div>'
        : '';
      diagEl.innerHTML =
        '<div class="audit-diag-box">' +
          '<div class="audit-diag-head">' +
            '<span>' + esc(lang === 'zh' ? '实时对账与责任人排查（本轮周周期）' : 'Live Attribution & Member Sync Health (Current Cycle)') + '</span>' +
            headStatus +
          '</div>' +
          poolHtml +
          corrHtml +
          soloHtml +
          memHtml +
        '</div>';
    }
  }

  // Integrity events
  const intEvents = data.integrityEvents || [];
  const intEl = document.getElementById('adminIntegrityList');
  if (!intEvents.length) {
    intEl.innerHTML = '<div style="font-size:12px;color:var(--good)">' + (lang === 'zh' ? '暂无风险异常记录，用量防篡改保护运行正常。' : 'No risk anomalies detected. Usage tamper protection is active.') + '</div>';
  } else {
    intEl.innerHTML = intEvents.slice(0, 15).map((ev) => {
      const desc = describeIntegrityEvent(ev);
      return '<div class="log-row"><div style="min-width:0;flex:1"><span class="ntag ' + (ev.severity === 'high' ? 'ntag-over' : 'ntag-warn') + '" title="' + esc(ev.kind) + '">' + esc(desc.tag) + '</span> ' + esc(desc.summary) +
        (desc.explain ? '<div style="font-size:11px;color:var(--body);margin-top:3px;line-height:1.45">' + esc(desc.explain) + '</div>' : '') +
        '<div style="font-size:11px;color:var(--muted);margin-top:3px" class="mono">' + esc(new Date(ev.detected_at).toLocaleString()) + '</div></div>' +
        '<button class="btn btn-sm btn-danger" style="width:27px;padding:0;flex-shrink:0" data-del-int="' + esc(ev.id) + '" aria-label="Delete">✕</button></div>';
    }).join('');
  }

  // Alert log
  const alerts = data.alerts || [];
  const alertEl = document.getElementById('adminAlertsList');
  if (!alerts.length) {
    alertEl.innerHTML = '<div style="font-size:12px;color:var(--muted)">' + (lang === 'zh' ? '暂无通知记录' : 'No alerts sent yet') + '</div>';
  } else {
    alertEl.innerHTML = alerts.slice(0, 12).map((a) =>
      '<div class="log-row"><div><div style="font-weight:500">' + esc(a.summary) + '</div><div style="font-size:11px;color:var(--muted);margin-top:2px" class="mono">' + esc(a.kind) + ' · ' + esc(new Date(a.sent_at).toLocaleString()) + '</div></div></div>'
    ).join('');
  }
}

// Color preset dots for new member
function syncColorPresetRing(hex) {
  const norm = String(hex || '').toLowerCase();
  document.querySelectorAll('#colorPresets button[data-pick-color]').forEach((b) => {
    b.classList.toggle('active', b.getAttribute('data-pick-color').toLowerCase() === norm);
  });
}
document.getElementById('colorPresets').addEventListener('click', (e) => {
  const dot = e.target.closest('button[data-pick-color]');
  if (!dot) return;
  const c = dot.getAttribute('data-pick-color');
  document.getElementById('newMemberColor').value = c;
  syncColorPresetRing(c);
});
document.getElementById('newMemberColor').addEventListener('input', (e) => {
  syncColorPresetRing(e.target.value);
});

// Settings modal sidebar switching
function activateAdminTab(tab) {
  currentAdminTab = tab;
  document.querySelectorAll('#adminTabs button').forEach((b) => b.classList.toggle('active', b.getAttribute('data-tab') === tab));
  document.querySelectorAll('.tab-pane').forEach((p) => p.classList.toggle('active', p.id === 'pane-' + tab));
  updateAdminHeaderTitle();
}
document.getElementById('adminTabs').addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-tab]');
  if (!btn) return;
  if (!hasAdminAuth()) return;
  activateAdminTab(btn.getAttribute('data-tab'));
});

document.getElementById('masterQuotaBtn')?.addEventListener('click', () => {
  pendingAdminTab = 'master';
  document.getElementById('adminBtn').click();
  if (hasAdminAuth()) activateAdminTab('master');
});

function toggleMemberExpand(id) {
  expandedMemberId = expandedMemberId === id ? null : id;
  if (!expandedMemberId) {
    focusedMemberDetail = null;
  }
  if (lastBoardData) {
    renderMemberRows(lastBoardData);
    if (expandedMemberId) {
      loadMemberDetail(expandedMemberId);
    } else {
      renderActivityChart(lastBoardData);
      renderModelBreakdown(lastBoardData);
    }
  } else {
    fetchBoard();
  }
}

document.getElementById('telemetryFocusChip')?.addEventListener('click', () => {
  expandedMemberId = null;
  focusedMemberDetail = null;
  if (lastBoardData) {
    renderMemberRows(lastBoardData);
    renderActivityChart(lastBoardData);
    renderModelBreakdown(lastBoardData);
  }
});

document.getElementById('shareLegend')?.addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-quick-period]');
  if (!btn) return;
  const nextP = btn.getAttribute('data-quick-period') || 'yesterday';
  period = nextP;
  customFrom = '';
  customTo = '';
  if (!chartModeManual) {
    chartMode = (period === 'today' || period === 'yesterday') ? 'hourly' : 'daily';
  }
  updateRangeTriggerLabel(null);
  fetchBoard({ triggerBtn: document.getElementById('rangeTrigger') });
});

function renderPricingEditor() {
  const listEl = document.getElementById('pricingEditorList');
  if (!listEl) return;
  const q = (document.getElementById('pricingSearchInput')?.value || '').trim().toLowerCase();
  const rows = (adminPricingTable || []).filter((r) => !q || r.id.includes(q) || String(r.label || '').toLowerCase().includes(q));
  if (!rows.length) {
    listEl.innerHTML = '<div style="font-size:11.5px;color:var(--muted);padding:6px 2px">' + (lang === 'zh' ? '无匹配模型' : 'No matching models') + '</div>';
    return;
  }
  listEl.innerHTML = rows.slice(0, 60).map((r) => {
    const badgeCls = r.isCustom ? 'ntag-warn' : r.source === 'builtin' ? 'ntag-gray' : 'ntag-good';
    const badgeTxt = r.isCustom ? (lang === 'zh' ? '自定义' : 'custom') : r.source;
    const isEditing = editingPriceId === r.id;
    const editForm = isEditing
      ? '<div class="pricing-edit-inline" data-edit-row="' + esc(r.id) + '">' +
          '<input type="number" step="0.01" min="0.001" data-pf="input" value="' + esc(r.input) + '" placeholder="In $/1M" title="Input $/1M" />' +
          '<input type="number" step="0.01" min="0.001" data-pf="output" value="' + esc(r.output) + '" placeholder="Out $/1M" title="Output $/1M" />' +
          '<input type="number" step="0.001" min="0" data-pf="cacheRead" value="' + esc(r.cacheRead) + '" placeholder="Cache $/1M" title="Cache Read $/1M" />' +
          '<button type="button" class="btn btn-sm btn-primary" data-pact="save" data-pid="' + esc(r.id) + '">' + esc(t('saveMember')) + '</button>' +
        '</div>'
      : '';
    return '<div class="pricing-item" style="flex-direction:column;align-items:stretch">' +
      '<div style="display:flex;align-items:center;justify-content:space-between;gap:4px 8px;flex-wrap:wrap">' +
        '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0;flex:1 1 200px;line-height:1.35">' +
          '<strong style="font-weight:500;word-break:break-word">' + esc(r.label) + '</strong>' +
          '<span class="ntag ' + badgeCls + '">' + esc(badgeTxt) + '</span>' +
        '</div>' +
        '<div style="display:flex;align-items:center;gap:6px;flex-shrink:0;margin-left:auto">' +
          '<span class="mono" style="color:var(--body)">' + esc(fmtRateShort(r)) + '</span>' +
          '<button type="button" class="btn btn-sm" data-pact="edit" data-pid="' + esc(r.id) + '">' + esc(isEditing ? t('cancel') : (lang === 'zh' ? '改价' : 'Edit')) + '</button>' +
          (r.isCustom ? '<button type="button" class="btn btn-sm btn-danger" data-pact="reset" data-pid="' + esc(r.id) + '">' + (lang === 'zh' ? '恢复' : 'Reset') + '</button>' : '') +
        '</div>' +
      '</div>' +
      editForm +
    '</div>';
  }).join('');
}

document.getElementById('togglePricingEditorBtn')?.addEventListener('click', () => {
  const box = document.getElementById('pricingEditorBox');
  if (!box) return;
  box.classList.toggle('open');
  if (box.classList.contains('open')) renderPricingEditor();
});
document.getElementById('pricingSearchInput')?.addEventListener('input', () => renderPricingEditor());
document.getElementById('pricingEditorList')?.addEventListener('click', async (e) => {
  const btn = e.target.closest('button[data-pact]');
  if (!btn) return;
  const act = btn.getAttribute('data-pact');
  const pid = btn.getAttribute('data-pid');
  if (!pid) return;
  if (act === 'edit') {
    editingPriceId = editingPriceId === pid ? '' : pid;
    renderPricingEditor();
    return;
  }
  if (act === 'save') {
    const row = document.querySelector('[data-edit-row="' + pid + '"]');
    if (!row) return;
    const inp = Number(row.querySelector('[data-pf="input"]').value);
    const out = Number(row.querySelector('[data-pf="output"]').value);
    const cr = Number(row.querySelector('[data-pf="cacheRead"]').value);
    if (!Number.isFinite(inp) || inp <= 0 || !Number.isFinite(out) || out <= 0 || !Number.isFinite(cr) || cr < 0) {
      showToast(lang === 'zh' ? '请输入有效的正数单价' : 'Invalid rate values', 'err');
      return;
    }
    const existingEntry = (adminPricingTable || []).find((x) => x.id === pid);
    const nextCustom = { ...(adminCustomPricing || {}), [pid]: { label: existingEntry?.label || pid, input: inp, output: out, cacheRead: cr, cacheWrite: inp } };
    await withBtnLoading(btn, async () => {
      await adminReq('/api/admin/settings', { method: 'PATCH', body: JSON.stringify({ customPricing: nextCustom }) });
      editingPriceId = '';
      showToast(lang === 'zh' ? '已保存自定义单价并重算看板' : 'Custom rate saved');
      await loadAdmin();
      await fetchBoard({ silent: true });
    });
    return;
  }
  if (act === 'reset') {
    const nextCustom = { ...(adminCustomPricing || {}) };
    delete nextCustom[pid];
    await withBtnLoading(btn, async () => {
      await adminReq('/api/admin/settings', { method: 'PATCH', body: JSON.stringify({ customPricing: Object.keys(nextCustom).length ? nextCustom : null }) });
      showToast(lang === 'zh' ? '已恢复为在线缓存单价' : 'Restored default rate');
      await loadAdmin();
      await fetchBoard({ silent: true });
    });
  }
});

document.getElementById('shareRibbon').addEventListener('click', (e) => {
  const seg = e.target.closest('.ribbon-seg');
  if (!seg) return;
  const id = seg.getAttribute('data-jump-member');
  if (!id) return;
  toggleMemberExpand(id);
});

document.getElementById('memberRows').addEventListener('click', (e) => {
  const row = e.target.closest('tr.member-row');
  if (!row) return;
  const id = row.getAttribute('data-member-id');
  if (!id) return;
  toggleMemberExpand(id);
});

document.getElementById('adminMemberList').addEventListener('click', async (e) => {
  const btn = e.target.closest('button[data-act]');
  if (!btn) return;
  const act = btn.getAttribute('data-act');
  const id = btn.getAttribute('data-id');
  if (!id) return;

  if (act === 'edit') {
    document.getElementById('edit-form-' + id)?.classList.toggle('open');
    return;
  }
  if (act === 'cancel-edit') {
    document.getElementById('edit-form-' + id)?.classList.remove('open');
    return;
  }
  if (act === 'save-edit') {
    const form = document.getElementById('edit-form-' + id);
    if (!form) return;
    const errSpan = form.querySelector('[data-edit-err="' + id + '"]');
    if (errSpan) errSpan.textContent = '';
    const val = (f) => form.querySelector('[data-f="' + f + '"]').value;
    const numOrNull = (f) => { const v = val(f).trim(); return v === '' ? null : Number(v); };
    const emailInput = val('email').trim();
    const patchBody = {
      name: val('name').trim(),
      role: val('role'),
      color: val('color'),
      quotaPct: numOrNull('quotaPct'),
      lockMode: val('lockMode'),
      lockReason: val('lockReason').trim(),
    };
    if (emailInput !== '') patchBody.email = emailInput;
    await withBtnLoading(btn, async () => {
      try {
        await adminReq('/api/admin/members/' + encodeURIComponent(id), {
          method: 'PATCH',
          body: JSON.stringify(patchBody),
        });
        showToast(lang === 'zh' ? '已保存成员设置' : 'Member updated');
        await loadAdmin();
        await fetchBoard({ silent: true });
      } catch (err) {
        if (errSpan) errSpan.textContent = err.message;
      }
    });
    return;
  }
  if (act === 'lock' || act === 'unlock') {
    const lockSrc = btn.getAttribute('data-lock-src') || 'manual';
    const rawLockUntil = Number(btn.getAttribute('data-lock-until') || 0);
    const nextLockMode = act === 'lock'
      ? 'locked'
      : (lockSrc === 'auto-quota' || lockSrc === 'auto-cap' ? 'unlocked' : 'auto');
    const cycleExemptUntil = nextLockMode === 'unlocked' && rawLockUntil > Date.now() ? rawLockUntil : null;
    await withBtnLoading(btn, async () => {
      await adminReq('/api/admin/members/' + encodeURIComponent(id), {
        method: 'PATCH',
        body: JSON.stringify({
          lockMode: nextLockMode,
          ...(nextLockMode === 'auto' ? { lockReason: '', lockUntil: null } : {}),
          ...(nextLockMode === 'unlocked' ? { lockUntil: cycleExemptUntil } : {}),
        }),
      });
      showToast(
        act === 'lock'
          ? (lang === 'zh' ? '已锁定该成员（客户端将在约 1 分钟内生效拦截）' : 'Member locked (client blocks within ~1 min)')
          : nextLockMode === 'unlocked'
            ? (lang === 'zh'
                ? (cycleExemptUntil ? '已解锁并豁免本轮自动锁（重置后自动恢复）' : '已解锁并豁免自动锁')
                : (cycleExemptUntil ? 'Unlocked for this cycle (auto-restores on reset)' : 'Unlocked and exempted from auto-lock'))
            : (lang === 'zh' ? '已解除锁定' : 'Member unlocked'),
      );
      await loadAdmin();
      await fetchBoard({ silent: true });
    });
    return;
  }
  if (act === 'toggle') {
    const isActive = btn.getAttribute('data-active') === '1';
    await withBtnLoading(btn, async () => {
      await adminReq('/api/admin/members/' + encodeURIComponent(id), {
        method: 'PATCH',
        body: JSON.stringify({ active: !isActive }),
      });
      showToast(lang === 'zh' ? (isActive ? '已停用成员' : '已恢复成员') : (isActive ? 'Member paused' : 'Member resumed'));
      await loadAdmin();
      await fetchBoard({ silent: true });
    });
    return;
  }
  if (act === 'rotate') {
    await withBtnLoading(btn, async () => {
      const res = await adminReq('/api/admin/members/' + encodeURIComponent(id) + '/rotate', { method: 'POST' });
      showInvite(res.inviteUri, res.member.name);
      document.getElementById('newInviteOut')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      showToast(lang === 'zh' ? '已重置专属接入命令，请复制发给成员' : 'Invite rotated');
    });
    return;
  }
  if (act === 'delete') {
    const ok = await showConfirmDialog({
      title: lang === 'zh' ? '移除家庭成员' : 'Remove family member',
      message: lang === 'zh' ? '确认移除该成员并清空其统计数据？移除后其登录会话将立即失效。' : 'Remove this member and clear their usage records? Their web session will be revoked immediately.',
      confirmText: lang === 'zh' ? '确认移除' : 'Remove',
    });
    if (!ok) return;
    await withBtnLoading(btn, async () => {
      await adminReq('/api/admin/members/' + encodeURIComponent(id), { method: 'DELETE' });
      if (expandedMemberId === id) expandedMemberId = null;
      await loadAdmin();
      await fetchBoard({ silent: true });
    });
  }
});

document.getElementById('copyMasterCmdBtn')?.addEventListener('click', async () => {
  const txt = document.getElementById('masterCliCmd')?.textContent?.trim() || 'agy-family sync --refresh-quota';
  try {
    await copyText(txt);
    showToast(lang === 'zh' ? '已复制立即同步命令，在终端粘贴执行即可刷新' : 'Sync command copied');
  } catch {}
});

document.getElementById('clearMasterQuotaBtn')?.addEventListener('click', async () => {
  const btn = document.getElementById('clearMasterQuotaBtn');
  const ok = await showConfirmDialog({
    title: lang === 'zh' ? '清除订阅额度记录' : 'Clear subscription quota',
    message: lang === 'zh' ? '确认清除已同步的家庭组主号及协同订阅额度快照？清除后将在下一次对话重新捕获。' : 'Clear synced subscription quota snapshots? They will be re-captured on the next turn.',
    confirmText: lang === 'zh' ? '确认清除' : 'Clear',
  });
  if (!ok) return;
  await withBtnLoading(btn, async () => {
    await adminReq('/api/admin/master-quota', { method: 'DELETE' });
    showToast(lang === 'zh' ? '已清除主号订阅额度记录' : 'Cleared');
    await loadAdmin();
    await fetchBoard({ silent: true });
  });
});

document.getElementById('adminIntegrityList').addEventListener('click', async (e) => {
  const btn = e.target.closest('button[data-del-int]');
  if (!btn) return;
  const id = btn.getAttribute('data-del-int');
  await withBtnLoading(btn, async () => {
    await adminReq('/api/admin/integrity/' + encodeURIComponent(id), { method: 'DELETE' });
    await loadAdmin();
    await fetchBoard({ silent: true });
  });
});

document.getElementById('clearIntegrityBtn').addEventListener('click', async () => {
  const btn = document.getElementById('clearIntegrityBtn');
  const ok = await showConfirmDialog({
    title: lang === 'zh' ? '清空防篡改审计记录' : 'Clear integrity audit log',
    message: lang === 'zh' ? '确认清空全部防篡改审计与离线巡检历史记录？此操作不可撤销。' : 'Clear all integrity audit events? This cannot be undone.',
    confirmText: lang === 'zh' ? '确认清空' : 'Clear all',
  });
  if (!ok) return;
  await withBtnLoading(btn, async () => {
    await adminReq('/api/admin/integrity/clear', { method: 'POST' });
    await loadAdmin();
    await fetchBoard({ silent: true });
  });
});

document.getElementById('checkOfflineBtn').addEventListener('click', async () => {
  const btn = document.getElementById('checkOfflineBtn');
  await withBtnLoading(btn, async () => {
    const res = await adminReq('/api/admin/check-offline', { method: 'POST' });
    const msg = document.getElementById('offlineCheckMsg');
    if (!res.offlineCount) {
      msg.style.color = 'var(--good)';
      msg.textContent = lang === 'zh' ? '全员在线（均在 ' + res.thresholdHours + 'h 阈值内）' : 'All members online within ' + res.thresholdHours + 'h';
    } else {
      msg.style.color = 'var(--warn)';
      const names = (res.offlineMembers || []).map((m) => m.name + '(' + m.offlineHours + 'h)').join('、');
      msg.textContent = lang === 'zh'
        ? '发现 ' + res.offlineCount + ' 人离线：' + names + (res.alertedMembers?.length ? '（已发送提醒）' : '（今日已提醒过）')
        : res.offlineCount + ' offline: ' + names;
    }
    await loadAdmin();
  });
});
`;
