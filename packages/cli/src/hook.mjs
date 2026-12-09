// Antigravity IDE + CLI native integration for agy-family:
// - Global `/family` Skill (~/.gemini/skills/family/SKILL.md)
// - PreInvocation hook: intercepts bare `/family` commands with 0 tokens (inline Markdown)
//   and optionally shows a gentle non-blocking reminder if the member is over their agreed cap.
// - Stop hook: triggers a detached, throttled background delta sync right after each turn.

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  buildSyncPayload,
  buildWindowsNodeInvocation,
  detectLocalActiveAccountHash,
  extractEmailFromHookPayload,
  fetchBoardSummary,
  fetchMemberLockStatus,
  getOrCreateSharedDeviceId,
  hashEmailSha256,
  inspectStatusLineTap,
  normalizeSha256Hex,
  noteAutoSyncCompleted,
  readLocalActiveEmailHint,
  readMasterConfig,
  rememberServerSyncInterval,
  requestWebLoginTicket,
  writeActiveAccountCache,
} from '../../core/src/index.mjs';
import { readHostsRegistry, resolveHostEntry, savedBoardCredentials } from './host.mjs';
import { formatPendingWindow } from '../../core/src/quota-display.mjs';
import { cancelPendingSync, wakePendingSync, withClientSyncLock } from './pending-sync.mjs';
import { assertCurrentClient, clientConfigDir, joinFamilyBoard, maybeRefreshSyncBinding, pushClientSync, readJsonSafe, writeJsonAtomic } from './client-state.mjs';
import {
  checkPreInvocationVersionReminder,
  formatInlineVersionNotice,
  isVersionBlockedError,
  recordVersionBlockResult,
} from './version-notice.mjs';

export { clientConfigDir };

export const FAMILY_HOOK_NAME = 'agy-family';
export const HOOK_CLIENT_VERSION = '0.6.53';
const OVER_CAP_REMINDER_COOLDOWN_MS = 30 * 60 * 1000;
const LOCK_CHECK_TTL_UNLOCKED_MS = 60 * 1000;
const LOCK_CHECK_TTL_LOCKED_MS = 15 * 1000;
const LOCK_UNSUPPORTED_TTL_MS = 10 * 60 * 1000;
const LOCK_ERROR_BACKOFF_MS = 30 * 1000;
const VALID_PERIODS = new Set(['today', '7d', 'cycle', '30d']);

export const FAMILY_SKILL_MD = `---
name: family
description: Operate agy-family — view Google Family Group Antigravity usage board, agreed quota progress, sync stats, audit payloads, deploy/upgrade boards, invite members, bind master quota, or troubleshoot sync issues. Use when the user runs /family or asks to deploy, join, manage, inspect, or debug agy-family.
---
<!-- agy-family: managed skill -->

# /family — Google Family Group Usage Board (\`agy-family\`)

## Zero-Token Slash Commands (Intercepted by \`PreInvocation\` Hook)

When the \`agy-family\` \`PreInvocation\` hook is active in \`~/.gemini/config/hooks.json\`, bare commands are handled locally before calling the model (**0 tokens**):
- \`/family\` or \`/family today|7d|cycle|30d\` — leaderboard & personal quota progress
- \`/family ls\` — list hosted & joined family groups, URLs, bound accounts & members
- \`/family open [group]\` — passwordless one-time browser login link
- \`/family sync\` or \`/family sync --full\` — trigger immediate delta or full sync
- \`/family audit\` — inspect the exact last uploaded JSON payload
- \`/family join agyfam://join?d=...\` / \`/family leave\`

## When This Skill Reaches the Model

Never print or expose secrets (\`AGY_FAMILY_ADMIN_KEY\`, \`host.json\`/\`hosts.json\` \`adminKey\`, \`client.json\` bearer tokens, or Google OAuth/keychain credentials).

### Common CLI Workflows (Node.js >= 22.13)
- **Check / sync / audit**: \`agy-family status --period 7d\`, \`agy-family sync --refresh-quota\`, \`agy-family audit\`, \`agy-family ls\`, \`agy-family open\`
- **Manager deploy or upgrade (Cloudflare Workers + D1)**:
  \`agy-family deploy\` (interactive ↑/↓ wizard on first run) · \`agy-family update --server\`
- **Bind master quota / invite member / link board**:
  \`agy-family master bind\` · \`agy-family invite "<Name>" --email "<gmail>" --quota 20\` · \`agy-family host link --url <url> --admin-key <key>\`
- **Member join / upgrade / uninstall**:
  \`npm i -g agy-family && agy-family join "agyfam://join?d=..."\` · \`agy-family update\` · \`agy-family uninstall [--purge-hosts]\`
- **Quick diagnostics**:
  - \`Invalid or revoked member token\`: ask manager for a fresh invite and re-run \`agy-family join "..."\`.
  - Admin console re-prompts after key rotation / \`v0.6.40\` upgrade: run \`agy-family open\` to issue a fresh key-bound \`HttpOnly\` admin session.
  - \`mismatch\` (\`非家庭组号 · 免计\`): active Google account differs from bound family email; non-family usage is safely excluded.
  - Outdated client (\`旧版\`): upgrade with \`agy-family update\`.
`;

function shQuote(value) {
  return `'${String(value).replaceAll("'", "'\\''")}'`;
}

export function agyHooksPath(home = homedir()) {
  return join(home, '.gemini', 'config', 'hooks.json');
}

export function agySkillDir(home = homedir()) {
  return join(home, '.gemini', 'skills', 'family');
}

export function agySkillPath(home = homedir()) {
  return join(agySkillDir(home), 'SKILL.md');
}

const ALLOWED_HOOK_EVENTS = new Set(['pre-invocation', 'stop', 'statusline']);

export function buildHookCommand(executable, cliPath, eventArg, platform = process.platform) {
  if (!ALLOWED_HOOK_EVENTS.has(eventArg)) {
    throw new Error(`Unsupported hook event: ${eventArg}`);
  }
  if (platform === 'win32') {
    const encodedUrl = Buffer.from(pathToFileURL(cliPath).href).toString('base64');
    return buildWindowsNodeInvocation(
      executable,
      `-e "process.argv=['node','agy-family','hook-run','${eventArg}'];import(Buffer.from('${encodedUrl}','base64').toString())"`,
    );
  }
  return `${shQuote(executable)} ${shQuote(cliPath)} hook-run ${eventArg}`;
}

function readHooksFile(filePath) {
  if (!existsSync(filePath)) return { exists: false, data: {}, error: null };
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { exists: true, data: null, error: 'hooks.json root must be a JSON object' };
    }
    return { exists: true, data: parsed, error: null };
  } catch (err) {
    return { exists: true, data: null, error: err?.message || 'Failed to parse hooks.json' };
  }
}

export function installAntigravityIntegration({
  home = homedir(),
  executable = process.execPath,
  cliPath,
  platform = process.platform,
} = {}) {
  if (!cliPath) throw new Error('cliPath is required to install Antigravity hook.');

  const skillFile = agySkillPath(home);
  mkdirSync(dirname(skillFile), { recursive: true });
  writeFileSync(skillFile, FAMILY_SKILL_MD, 'utf8');

  const hooksFile = agyHooksPath(home);
  const { data, error } = readHooksFile(hooksFile);
  if (error) {
    throw new Error(`Cannot update ${hooksFile}: ${error}`);
  }

  const nextHooks = {
    ...(data || {}),
    [FAMILY_HOOK_NAME]: {
      PreInvocation: [
        {
          type: 'command',
          command: buildHookCommand(executable, cliPath, 'pre-invocation', platform),
          timeout: 15,
        },
      ],
      Stop: [
        {
          type: 'command',
          command: buildHookCommand(executable, cliPath, 'stop', platform),
          timeout: 5,
        },
      ],
    },
  };
  writeJsonAtomic(hooksFile, nextHooks);

  return { hooksFile, skillFile, installed: true };
}

export function uninstallAntigravityIntegration({ home = homedir() } = {}) {
  const hooksFile = agyHooksPath(home);
  const skillDir = agySkillDir(home);

  cancelPendingSync(home);
  let removedHook = false;
  const { exists, data, error } = readHooksFile(hooksFile);
  if (exists && !error && data && Object.prototype.hasOwnProperty.call(data, FAMILY_HOOK_NAME)) {
    const next = { ...data };
    delete next[FAMILY_HOOK_NAME];
    writeJsonAtomic(hooksFile, next);
    removedHook = true;
  }

  let removedSkill = false;
  if (existsSync(skillDir)) {
    rmSync(skillDir, { recursive: true, force: true });
    removedSkill = true;
  }

  return { hooksFile, skillDir, removedHook, removedSkill };
}

export function inspectAntigravityIntegration({ home = homedir() } = {}) {
  const hooksFile = agyHooksPath(home);
  const skillFile = agySkillPath(home);
  const { data, error } = readHooksFile(hooksFile);
  const entry = !error && data ? data[FAMILY_HOOK_NAME] : null;
  const hookInstalled = Boolean(entry && typeof entry === 'object');
  const hookEnabled = hookInstalled && entry.enabled !== false;
  const skillInstalled = existsSync(skillFile);
  return {
    hooksFile,
    skillFile,
    hookInstalled,
    hookEnabled,
    skillInstalled,
    parseError: error,
  };
}

// --- Zero-Token `/family` Slash Command Parser & Renderer ---

function tokenize(input) {
  const tokens = [];
  let cur = '';
  let quote = null;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (cur) {
        tokens.push(cur);
        cur = '';
      }
      continue;
    }
    cur += ch;
  }
  if (quote) return null;
  if (cur) tokens.push(cur);
  return tokens;
}

export function parseFamilySlashCommand(rawInput) {
  const trimmed = String(rawInput || '').trim();
  if (!trimmed) return null;
  const tokens = tokenize(trimmed);
  if (!tokens || tokens.length === 0) return null;
  const head = tokens[0].toLowerCase();
  if (head !== '/family' && head !== '/agy-family') return null;

  const rest = tokens.slice(1);
  if (rest.length === 0) return { kind: 'status', period: 'today' };

  const sub = rest[0].toLowerCase();
  if (VALID_PERIODS.has(sub) && rest.length === 1) {
    return { kind: 'status', period: sub };
  }
  if ((sub === 'status' || sub === 'board') && rest.length <= 2) {
    const p = (rest[1] || 'today').toLowerCase();
    if (!VALID_PERIODS.has(p)) return null;
    return { kind: 'status', period: p };
  }
  if (sub === 'sync' && rest.length <= 2) {
    const flag = rest[1]?.toLowerCase();
    if (flag && flag !== '--full' && flag !== 'full') return null;
    return { kind: 'sync', fullSync: Boolean(flag) };
  }
  if ((sub === 'ls' || sub === 'list' || sub === 'info' || sub === 'groups') && rest.length === 1) {
    return { kind: 'ls' };
  }
  if (sub === 'open' && rest.length <= 2) {
    const arg = rest[1] || '';
    const low = arg.toLowerCase();
    if (!arg || low === '--link' || low === 'link') {
      return { kind: 'open', linkOnly: Boolean(arg), group: '', joined: false };
    }
    if (low === '--joined' || low === 'joined') {
      return { kind: 'open', linkOnly: false, group: '', joined: true };
    }
    return { kind: 'open', linkOnly: false, group: arg, joined: false };
  }
  if (sub === 'audit' && rest.length === 1) {
    return { kind: 'audit' };
  }
  if (sub === 'join' && rest.length === 2) {
    return { kind: 'join', invite: rest[1] };
  }
  if (sub === 'leave' && rest.length === 1) {
    return { kind: 'leave' };
  }
  if ((sub === 'help' || sub === '-h' || sub === '--help') && rest.length === 1) {
    return { kind: 'help' };
  }

  // Anything else (e.g. "/family why did cost spike today?") falls through to the AI model via SKILL.md.
  return null;
}

function fmtUsd(n) {
  return `$${(Number(n) || 0).toFixed(2)}`;
}

function numSafe(val, fallback = 0) {
  const n = Number(val);
  return Number.isFinite(n) ? Math.round(n * 10) / 10 : fallback;
}

function sanitizeMdInline(val, maxLen = 80) {
  return String(val ?? '')
    .replace(/\x1b\[[0-9;]*[A-Za-z]/g, '')
    .replace(/[\x00-\x1f\x7f]+/g, ' ')
    .replace(/[\\|`*_[\]<>#]/g, (ch) => `\\${ch}`)
    .trim()
    .slice(0, maxLen);
}

function makeBar(pct, width = 10) {
  const filled = Math.max(0, Math.min(width, Math.round(((Number(pct) || 0) / 100) * width)));
  return '█'.repeat(filled) + '░'.repeat(width - filled);
}

function sanitizePlainInline(val, maxLen = 160) {
  return String(val ?? '')
    .replace(/\x1b\[[0-9;]*[A-Za-z]/g, '')
    .replace(/[\x00-\x1f\x7f]+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function buildLockBlockedResponse(plainMessage) {
  return {
    injectSteps: [
      {
        errorMessage: {
          userMessage: plainMessage,
        },
      },
    ],
    terminationBehavior: 'terminate',
  };
}

function detectHookSurface(payload) {
  const hint = `${String(payload?.transcriptPath || '')} ${String(payload?.artifactDirectoryPath || '')}`.toLowerCase();
  if (/[\\/]antigravity-ide[\\/]/.test(hint)) return 'desktop';
  if (/[\\/]antigravity-cli[\\/]/.test(hint)) return 'cli';
  if (/[\\/]antigravity[\\/]/.test(hint)) return 'desktop';
  return 'cli';
}

async function isSurfaceOnPersonalAccount({ cfg, payload, hookEmailHash, home, now }) {
  const expected = normalizeSha256Hex(cfg?.expectedEmailHash || '');
  if (!expected) return false;
  if (hookEmailHash) return hookEmailHash !== expected;
  const surface = detectHookSurface(payload);
  try {
    const detected = await detectLocalActiveAccountHash({
      home,
      clientKind: surface === 'desktop' ? 'extension' : 'cli',
      expectedEmailHash: expected,
      now,
    });
    const slotHash = normalizeSha256Hex(
      surface === 'desktop'
        ? detected?.bySource?.desktop || detected?.emailHash || ''
        : detected?.bySource?.cli || detected?.emailHash || '',
    );
    return Boolean(slotHash && slotHash !== expected);
  } catch {
    return false;
  }
}

function isEffectiveLockActive(lock, now) {
  if (!lock || lock.locked !== true) return false;
  const until = Number(lock.until) || 0;
  if (until > 0 && until <= now) return false;
  return true;
}

function formatLockBlockedMessage({ lock, statusSnapshot, cfg, now }) {
  const parts = [];
  const src = String(lock?.source || 'manual');
  const reason = sanitizePlainInline(lock?.reason || '', 160);
  if (src === 'manual') {
    parts.push(`家庭组管理员已手动锁定当前成员${reason ? `（原因：${reason}）` : ''}。`);
  } else if (src === 'auto-quota') {
    const qUsed = statusSnapshot?.quotaUsedPct;
    const pUsed = statusSnapshot?.poolUsedPct;
    const qPct = statusSnapshot?.quotaPct;
    const detail =
      qUsed != null && pUsed != null && qPct != null
        ? `（已用个人限额 ${numSafe(qUsed)}%，占共享池 ${numSafe(pUsed)}% / 分配份额 ${numSafe(qPct)}%）`
        : '';
    parts.push(`本轮家庭组共享额度已达到约定上限${detail}，已按管理员策略自动暂停使用。`);
  } else if (src === 'auto-cap') {
    parts.push('已达到家庭组管理员设置的消费上限，已按策略自动暂停使用。');
  } else {
    parts.push('当前成员已被家庭组管理员暂停使用。');
  }
  const until = Number(lock?.until || statusSnapshot?.resetAt || 0);
  if (until > now) {
    parts.push(`预计 ${fmtResetCdShort(until - now)} 后自动恢复。`);
  }
  const link = boardLinkFromConfig(cfg);
  parts.push(
    `如需继续使用，请切换到自己的非家庭组 Google 账号（切号后自动放行），或联系管理员在后台解锁；输入 /family 可查看详情${link ? `（${link}）` : ''}。`,
  );
  return `🔒 agy-family 已拦截本次请求（0 Tokens）：${parts.join(' ')}`;
}

async function resolveCurrentLockSnapshot({ cfg, lastRes, lockStatePath, fetchFn, now, allowNetwork = true }) {
  if (!cfg?.url || !cfg?.token) return null;
  const cached = readJsonSafe(lockStatePath);
  const cachedMatches =
    cached &&
    cached.url === cfg.url &&
    (!cfg.memberId || !cached.memberId || cached.memberId === cfg.memberId);
  const cachedSnap = cachedMatches ? cached : null;
  const cachedAt = Number(cachedSnap?.checkedAt || 0);
  const cachedSyncedAt = Number(cachedSnap?.syncedAt || 0);
  const lastResSyncedAt = Number(lastRes?.syncedAt || 0);
  const lastResLock = lastRes?.member?.lock && typeof lastRes.member.lock === 'object' ? lastRes.member.lock : null;

  let activeSnap = cachedSnap;
  if (lastResLock && lastResSyncedAt >= cachedSyncedAt) {
    activeSnap = {
      ...(cachedSnap || {}),
      url: cfg.url,
      syncedAt: lastResSyncedAt,
      checkedAt: Math.max(cachedAt, lastResSyncedAt),
      lock: lastResLock,
      quotaMode: lastRes.member.quotaMode,
      quotaStatus: lastRes.member.quotaStatus,
      quotaUsedPct: lastRes.member.quotaUsedPct,
      poolUsedPct: lastRes.member.poolUsedPct,
      quotaPct: lastRes.member.quotaPct,
      resetAt: lastRes.member.resetAt || lastRes.member.lock?.until || null,
      capStatus: lastRes.member.capStatus,
      capReason: lastRes.member.capReason,
    };
  }

  const currentlyLocked = isEffectiveLockActive(activeSnap?.lock, now);
  const unsupportedAt = Number(cachedSnap?.unsupportedAt || 0);
  const errorAt = Number(cachedSnap?.errorAt || 0);
  const ttlMs = currentlyLocked ? LOCK_CHECK_TTL_LOCKED_MS : LOCK_CHECK_TTL_UNLOCKED_MS;
  const shouldRefresh =
    allowNetwork &&
    now - Math.max(cachedAt, lastResSyncedAt) >= ttlMs &&
    (!unsupportedAt || now - unsupportedAt >= LOCK_UNSUPPORTED_TTL_MS) &&
    (!errorAt || now - errorAt >= LOCK_ERROR_BACKOFF_MS);

  if (shouldRefresh) {
    const res = await fetchMemberLockStatus({ url: cfg.url, token: cfg.token, fetchFn, timeoutMs: 1200 });
    if (res.ok && res.data?.lock) {
      const nextSnap = {
        url: cfg.url,
        memberId: res.data.memberId || cfg.memberId || null,
        checkedAt: now,
        syncedAt: now,
        lock: res.data.lock,
        quotaMode: res.data.quotaMode,
        quotaStatus: res.data.quotaStatus,
        quotaUsedPct: res.data.quotaUsedPct,
        poolUsedPct: res.data.poolUsedPct,
        quotaPct: res.data.quotaPct,
        resetAt: res.data.resetAt || res.data.lock?.until || null,
        capStatus: res.data.capStatus,
        capReason: res.data.capReason,
      };
      writeJsonAtomic(lockStatePath, nextSnap, 0o600);
      return nextSnap;
    }
    if (res.unsupported) {
      writeJsonAtomic(lockStatePath, { ...(activeSnap || {}), url: cfg.url, checkedAt: now, unsupportedAt: now }, 0o600);
    } else {
      writeJsonAtomic(lockStatePath, { ...(activeSnap || {}), url: cfg.url, errorAt: now }, 0o600);
    }
  }

  return activeSnap;
}

function buildZeroTokenMarkdownResponse(markdown, plainSummary = 'Displayed agy-family output to user.') {
  return {
    injectSteps: [
      {
        systemMessage: {
          systemMessage: plainSummary,
          metadata: {
            user_markdown: markdown,
          },
        },
      },
    ],
    terminationBehavior: 'terminate',
  };
}

function buildGentleReminderResponse(markdown) {
  return {
    injectSteps: [
      {
        systemMessage: {
          systemMessage: '',
          metadata: {
            user_markdown: markdown,
          },
        },
      },
    ],
    terminationBehavior: '',
  };
}

function boardLinkFromConfig(cfg) {
  if (!cfg?.url) return '';
  let target = cfg.url;
  if (cfg.viewKey) {
    const sep = target.includes('?') ? '&' : '?';
    target += `${sep}key=${encodeURIComponent(cfg.viewKey)}`;
  }
  if (cfg.memberId) {
    target += `#me=${encodeURIComponent(cfg.memberId)}`;
  }
  return target;
}

function fmtResetCdShort(ms) {
  if (!ms || !Number.isFinite(Number(ms)) || Number(ms) <= 0) return '';
  const mins = Math.ceil(Number(ms) / 60_000);
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  const remM = mins % 60;
  if (h < 24) return remM > 0 ? `${h}h${remM}m` : `${h}h`;
  const d = Math.floor(h / 24);
  const remH = h % 24;
  return remH > 0 ? `${d}d${remH}h` : `${d}d`;
}

function formatStatusMarkdown(board, cfg) {
  const periodLabel = { today: '今日', '7d': '近 7 天', cycle: '本周期', '30d': '近 30 天' }[board.period] || sanitizeMdInline(board.period, 20);
  const s = board.summary || {};
  const mq = board.masterSubscriptionQuota;
  const masterLine = mq && mq.configured
    ? (() => {
        const g = mq.gemini || {};
        const tp = mq.thirdParty || {};
        const fmtP = (pct, ms) => (pct !== null && pct !== undefined ? `\`${numSafe(pct)}%\`${ms ? ` (${fmtResetCdShort(ms)})` : ''}` : '`—`');
        const tier = mq.planTier ? ` (${sanitizeMdInline(mq.planTier, 40)})` : '';
        return `**主号订阅额度${tier}**：Gemini 5h ${fmtP(g.fiveHourPct, g.fiveHourResetInMs)} · 周 ${fmtP(g.weeklyPct, g.weeklyResetInMs)} | Claude 5h ${fmtP(tp.fiveHourPct, tp.fiveHourResetInMs)} · 周 ${fmtP(tp.weeklyPct, tp.weeklyResetInMs)}`;
      })()
    : '';
  const summaryLine = `**家庭组总览**：在线 \`${numSafe(s.onlineCount)}/${numSafe(s.memberCount)}\`（上限 ${numSafe(s.maxMembers || 6)} 人） · 按百分比份额核算（折算参考 \`${fmtUsd(s.totalUsd)}\`）`;

  const pendingNotices = (s.quotaWindows || [])
    .filter((w) => w.status === 'pending' && (w.reason === 'no-matching-usage' || String(w.pool || '').endsWith('weekly')))
    .map((w) => {
      const hasUsage = (Number(w.tokens) || 0) > 0 || (Number(w.steps) || 0) > 0;
      return w.reason === 'coverage' && hasUsage
        ? `ℹ️ 额度估算中（待核对） · ${formatPendingWindow(w)}`
        : `⚠️ 家庭额度待核对 · ${formatPendingWindow(w)}`;
    });

  const lines = [
    `### ${sanitizeMdInline(board.boardTitle, 60) || 'Google 家庭组透明看板'} · ${periodLabel} *(0 tokens)*`,
    '',
    ...(masterLine ? [masterLine, ''] : []),
    summaryLine,
    ...pendingNotices,
    '',
    '| 家庭成员 | 状态 | 分配份额与进度 | 已上报用量占比 | Tokens / 步数 |',
    '| :--- | :--- | :--- | ---: | ---: |',
  ];

  for (const m of board.members || []) {
    const badges = [];
    if (m.role === 'manager') badges.push('主号');
    if (cfg?.memberId && m.id === cfg.memberId) badges.push('我');
    const safeName = sanitizeMdInline(m.name, 40) || 'member';
    const nameStr = badges.length ? `**${safeName}** (${badges.join('·')})` : safeName;
    const qPct = numSafe(m.quotaPct ?? (s.memberCount > 0 ? Math.round((100 / s.memberCount) * 10) / 10 : 100));
    const qUsed = numSafe(m.quotaUsedPct ?? (qPct > 0 ? Math.round(((Number(m.sharePct) || 0) / qPct) * 1000) / 10 : 0));
    const qStatus = m.quotaStatus || 'ok';
    const acctBadge =
      m.accountStatus === 'mismatch'
        ? ' · ⏸非家庭号免计'
        : m.accountStatus === 'verified'
          ? ' · ✓家庭组号'
          : '';
    const lockBadge = m.lock?.locked ? ' · 🔒已锁定' : '';
    const statusStr =
      (qStatus === 'over' ? '🔴 超份额' : qStatus === 'warn' ? '🟡 偏高' : m.online ? '🟢 在线' : '⚪ 离线') + lockBadge + acctBadge;
    const progress = qStatus === 'pending' ? `待核对（分配 ${qPct}%）` : `\`${makeBar(Math.min(100, qUsed))}\` 份额 ${qPct}%`;
    lines.push(`| ${nameStr} | ${statusStr} | ${progress} | **${numSafe(m.sharePct)}%** | ${numSafe(m.usedTokens)} / ${numSafe(m.steps)} |`);
  }

  for (const m of board.members || []) {
    for (const dev of m.recentDevices || []) {
      lines.push(`\n${sanitizeMdInline(m.name, 40)} ${sanitizeMdInline(dev.tag, 12)} · 用量同步至 ${dev.usageThroughAt ? new Date(dev.usageThroughAt).toLocaleString() : '未知'}`);
    }
  }
  const link = boardLinkFromConfig(cfg);
  if (link) {
    lines.push('', `🔗 看板地址：${link}`);
  }
  const verNotice = formatInlineVersionNotice({
    localVersion: HOOK_CLIENT_VERSION,
    serverVersion: board?.serverVersion || '',
    minClientVersion: cfg?._lastRes?.minClientVersion || '',
    blockedByMinVersion: Boolean(cfg?._lastRes?.blockedByMinVersion),
  });
  if (verNotice) {
    lines.push('', verNotice);
  }
  lines.push('', '`命令：/family [today|7d|cycle|30d] · /family ls · /family open · /family sync · /family audit`');
  return lines.join('\n');
}

export async function handlePreInvocation(
  payload,
  {
    home = homedir(),
    fetchFn = globalThis.fetch,
    now = Date.now(),
    syncRunner = null,
  } = {},
) {
  if (!payload || typeof payload !== 'object') return {};

  const surface = detectHookSurface(payload);
  const hookEmail = extractEmailFromHookPayload(payload);
  const hookEmailHash = hookEmail ? hashEmailSha256(hookEmail) : '';
  if (hookEmailHash) {
    writeActiveAccountCache(hookEmailHash, { home, slot: surface, source: 'hook', now });
  }

  const cfgPath = join(clientConfigDir(home), 'client.json');
  const lastResPath = join(clientConfigDir(home), 'last-result.json');
  const lastPayloadPath = join(clientConfigDir(home), 'last-payload.json');
  const reminderPath = join(clientConfigDir(home), 'last-reminder.json');
  const lockStatePath = join(clientConfigDir(home), 'lock-state.json');

  // For subsequent invocations within an active turn (invocationNum > 0), only enforce hard locks
  // (using cached lock state, refreshing at most once per minute to stop runaway multi-step loops).
  if (typeof payload.invocationNum === 'number' && payload.invocationNum !== 0) {
    const cfg = readJsonSafe(cfgPath);
    if (!cfg?.url || !cfg?.token) return {};
    const lastRes = readJsonSafe(lastResPath);
    const lockSnap = await resolveCurrentLockSnapshot({ cfg, lastRes, lockStatePath, fetchFn, now, allowNetwork: true });
    if (isEffectiveLockActive(lockSnap?.lock, now)) {
      const personal = await isSurfaceOnPersonalAccount({ cfg, payload, hookEmailHash, home, now });
      if (!personal) {
        return buildLockBlockedResponse(formatLockBlockedMessage({ lock: lockSnap.lock, statusSnapshot: lockSnap, cfg, now }));
      }
    }
    return {};
  }

  const cmd = parseFamilySlashCommand(payload.lastUserInput);

  // Normal prompt (not a bare /family slash command): enforce active locks (0 tokens), or inject a non-blocking gentle reminder.
  if (!cmd) {
    const cfg = readJsonSafe(cfgPath);
    const lastRes = readJsonSafe(lastResPath);
    if (!cfg?.url) return {};

    const lockSnap = await resolveCurrentLockSnapshot({ cfg, lastRes, lockStatePath, fetchFn, now, allowNetwork: true });
    if (isEffectiveLockActive(lockSnap?.lock, now)) {
      const personal = await isSurfaceOnPersonalAccount({ cfg, payload, hookEmailHash, home, now });
      if (!personal) {
        return buildLockBlockedResponse(formatLockBlockedMessage({ lock: lockSnap.lock, statusSnapshot: lockSnap, cfg, now }));
      }
      return {};
    }

    if (!lastRes) return {};

    const tryVersionReminder = () => {
      const verNotice = checkPreInvocationVersionReminder({
        localVersion: HOOK_CLIENT_VERSION,
        lastRes,
        home,
        now,
      });
      return verNotice ? buildGentleReminderResponse(verNotice) : {};
    };

    let member = lastRes?.member;
    const isQuotaOver = member?.quotaStatus === 'over';
    const isLegacyCapOver = !member?.quotaStatus && member?.capStatus === 'over';
    if (!member || (!isQuotaOver && !isLegacyCapOver)) {
      return tryVersionReminder();
    }
    const prevRem = readJsonSafe(reminderPath);
    if (prevRem && now - Number(prevRem.sentAt || 0) < OVER_CAP_REMINDER_COOLDOWN_MS) {
      return tryVersionReminder();
    }
    if (member.quotaMode === 'subscription') {
      // Another device can put the family back into reconciliation since our last sync.
      try {
        const fresh = await fetchBoardSummary({ ...cfg, period: 'today', fetchFn, timeoutMs: 1500 });
        const current = fresh.members?.find((m) => m.id === member.id);
        if (fresh.summary?.quotaMode !== 'subscription' || current?.quotaStatus !== 'over') {
          return tryVersionReminder();
        }
        member = { ...member, ...current };
      } catch {
        return tryVersionReminder();
      }
    }
    writeJsonAtomic(reminderPath, { sentAt: now }, 0o600);
    const link = boardLinkFromConfig(cfg);
    if (isQuotaOver) {
      const detail =
        member.quotaMode === 'subscription'
          ? `本轮周额度已用个人限额 \`${numSafe(member.quotaUsedPct)}%\`（占总池 \`${numSafe(member.poolUsedPct)}%\` / 分配份额 \`${numSafe(member.quotaPct)}%\`）`
          : member.quotaMode === 'pool'
            ? `个人池份额已用 \`${numSafe(member.quotaUsedPct)}%\`（分配份额 \`${numSafe(member.quotaPct)}%\`）`
            : `今日组内占比 \`${numSafe(member.sharePct)}%\`（分配份额 \`${numSafe(member.quotaPct)}%\`）`;
      return buildGentleReminderResponse(
        `> **agy-family 提醒**：你的家庭组配额已超出约定比例（${detail}），建议错峰或节流以照顾家庭组共享额度。输入 \`/family\` 查看详情${link ? ` · ${link}` : ''}。`,
      );
    }
    const reasonMap = { daily: '今日', weekly: '近 7 天', cycle: '本周期' };
    const scope = reasonMap[member.capReason] || '当前窗口';
    const used =
      member.capReason === 'weekly'
        ? member.weeklyUsedUsd
        : member.capReason === 'cycle'
          ? member.cycleUsedUsd
          : member.dailyUsedUsd;
    const cap =
      member.capReason === 'weekly'
        ? member.weeklyCapUsd
        : member.capReason === 'cycle'
          ? member.cycleCapUsd
          : member.dailyCapUsd;
    const pct =
      member.capReason === 'weekly'
        ? member.weeklyPct
        : member.capReason === 'cycle'
          ? member.cyclePct
          : member.dailyPct;
    return buildGentleReminderResponse(
      `> **agy-family 提醒**：你已达到${scope}约定上限（\`${fmtUsd(used)} / ${fmtUsd(cap)}\`，\`${numSafe(pct)}%\`），建议错峰或节流以照顾家庭组共享额度。输入 \`/family\` 查看详情${link ? ` · ${link}` : ''}。`,
    );
  }

  if (cmd.kind === 'help') {
    return buildZeroTokenMarkdownResponse(
      [
        '### `/family` 指令速查 *(0 tokens)*',
        '',
        '- `/family` 或 `/family 7d` / `/family cycle` / `/family 30d` — 查看家庭组用量排行与主号订阅余量',
        '- `/family ls` — 一览本机管理与加入的所有家庭组（网址、主号、成员与当前账号）',
        '- `/family open [组名或序号]` — 生成一次性免密登录链接打开网页看板（无需密码）',
        '- `/family sync` 或 `/family sync --full` — 立即增量/全量同步本机 IDE + CLI 用量',
        '- `/family audit` — 查看最近一次上报的脱敏 JSON（隐私审计）',
        '- `/family join agyfam://join?d=...` — 粘贴邀请码加入或切换家庭组',
        '- `/family leave` — 退出家庭组并删除本地凭证',
      ].join('\n'),
    );
  }

  if (cmd.kind === 'ls') {
    const reg = readHostsRegistry({ home });
    const cfgLocal = readJsonSafe(cfgPath);
    const localAcct = readLocalActiveEmailHint({ home });
    const mCfg = readMasterConfig({ home });
    const tapSt = inspectStatusLineTap({ home });

    const lines = ['### `agy-family` 家庭组与账号总览 *(0 tokens)*', ''];
    lines.push(
      `**本机当前 Antigravity 账号**：${localAcct ? `\`${localAcct.maskedEmail}\` (${localAcct.source})` : '未检测到本地登录'}`,
    );
    lines.push('');

    lines.push(`#### 🏠 我管理的家庭组（${reg.hosts.length}）`);
    if (reg.hosts.length === 0) {
      lines.push('- 暂无（终端运行 `agy-family deploy --self` 可一键免费部署家庭组看板）');
    } else {
      reg.hosts.forEach((h, idx) => {
        const activeBadge = h.id === reg.active ? ' `当前默认`' : '';
        lines.push(
          `- **[${idx + 1}] ${h.id}**（${h.boardTitle || 'Antigravity 家庭组'}）${activeBadge} — ${h.url || '(未知)'}`,
        );
      });
    }
    lines.push('');

    lines.push('#### 👥 我加入的家庭组');
    if (!cfgLocal?.url) {
      lines.push('- 暂未加入（执行 `/family join agyfam://join?d=...` 加入家庭组）');
    } else {
      const joinedUrl = String(cfgLocal.url).replace(/\/+$/, '');
      const sameIdx = reg.hosts.findIndex((h) => h.url === joinedUrl);
      const sameNote = sameIdx >= 0 ? ` *(同我管理的家庭组 [${sameIdx + 1}] ${reg.hosts[sameIdx].id})*` : '';
      let acctNote = '';
      if (cfgLocal.expectedEmailHash) {
        if (localAcct?.emailHash) {
          acctNote =
            localAcct.emailHash === cfgLocal.expectedEmailHash
              ? ' · `✓ 账号匹配`'
              : ' · `⚠ 账号不匹配（暂停上报）`';
        } else {
          acctNote = ' · 已绑定 SHA-256 邮箱';
        }
      }
      lines.push(
        `- **${cfgLocal.boardTitle || joinedUrl}**${sameNote} — ${joinedUrl}`,
      );
      lines.push(`  - 成员：**${cfgLocal.memberName || '(已绑定)'}**${acctNote}`);
    }
    lines.push('');

    lines.push(
      `**主号余量采集**：${mCfg ? `\`${mCfg.maskedEmail || '已绑定'}\`（${tapSt.installed ? (tapSt.chained ? '已激活 · 链式共存' : '已激活 · 独立') : '未安装 statusLine'}）` : '未绑定'}`,
    );
    lines.push('', '`终端完整实时详情：agy-family ls · 切换默认家庭组：agy-family host use <组名或序号>`');
    return buildZeroTokenMarkdownResponse(lines.join('\n'));
  }

  if (cmd.kind === 'join') {
    try {
      const nextCfg = await joinFamilyBoard(cmd.invite, { home, now, fetchFn });
      const syncOut = syncRunner
        ? await syncRunner({ cfg: nextCfg, fullSync: true, home })
        : await runHeadlessSync({ cfg: nextCfg, fullSync: true, home, fetchFn });
      return buildZeroTokenMarkdownResponse(
        `✅ 已加入家庭组 **${nextCfg.boardTitle || nextCfg.url}**（成员：**${nextCfg.memberName || '已绑定'}**），并完成首次同步（\`${syncOut?.acceptedBuckets ?? 0}\` 个小时桶）。\n\n输入 \`/family\` 查看家庭组实时看板。`,
      );
    } catch (err) {
      return buildZeroTokenMarkdownResponse(`❌ 加入失败：${err?.message || err}`);
    }
  }

  if (cmd.kind === 'leave') {
    cancelPendingSync(home);
    if (existsSync(cfgPath)) rmSync(cfgPath, { force: true });
    if (existsSync(lastResPath)) rmSync(lastResPath, { force: true });
    if (existsSync(lockStatePath)) rmSync(lockStatePath, { force: true });
    rmSync(join(clientConfigDir(home), 'family-quota-auth.json'), { force: true });
    rmSync(join(clientConfigDir(home), 'account-ledger.json'), { force: true });
    return buildZeroTokenMarkdownResponse('✅ 已退出家庭组并清除本地邀请 Token（~/.config/agy-family/client.json）。');
  }

  if (cmd.kind === 'audit') {
    const last = readJsonSafe(lastPayloadPath);
    if (!last) {
      return buildZeroTokenMarkdownResponse('尚未同步过数据。先执行 `/family sync` 后即可查看最近一次上报的脱敏 JSON。');
    }
    const preview = JSON.stringify(last, null, 2);
    const trimmed = preview.length > 3500 ? `${preview.slice(0, 3500)}\n... (已截断，完整内容请运行 agy-family audit)` : preview;
    return buildZeroTokenMarkdownResponse(
      `### 最近一次上报原始 JSON（隐私审计 · 0 tokens）\n\n\`\`\`json\n${trimmed}\n\`\`\``,
    );
  }

  const cfg = readJsonSafe(cfgPath);
  const hostCfg = resolveHostEntry('', { home });

  if (cmd.kind === 'open') {
    let targetHost = null;
    if (cmd.group) {
      targetHost = resolveHostEntry(cmd.group, { home });
      if (!targetHost) {
        return buildZeroTokenMarkdownResponse(
          `❌ 未找到名为 \`${cmd.group}\` 的家庭组。输入 \`/family ls\` 查看所有已记录的家庭组。`,
        );
      }
    } else if (!cmd.joined) {
      targetHost = hostCfg;
    }

    const openUrl = (cmd.joined ? cfg?.url : targetHost?.url || cfg?.url) || '';
    const saved = savedBoardCredentials(openUrl, { client: cfg, host: targetHost, home });
    const openAdminKey = cmd.joined ? '' : saved.adminKey;
    const openToken = saved.token;

    if (!openUrl || (!openToken && !openAdminKey)) {
      return buildZeroTokenMarkdownResponse(
        '尚未加入家庭组。请粘贴家庭组管理员发来的邀请码执行：\n\n`/family join agyfam://join?d=...`',
      );
    }
    try {
      const ticketRes = await requestWebLoginTicket({
        url: openUrl,
        token: openToken,
        adminKey: openAdminKey,
        readonly: Boolean(cmd.joined),
        ttlSec: 120,
        fetchFn,
      });
      const roleNote = ticketRes.scope === 'admin' ? '管理员免密会话' : '成员免密会话';
      return buildZeroTokenMarkdownResponse(
        `### 一次性免密登录链接（${roleNote} · ${ticketRes.expiresInSec}s 单次有效 · 0 tokens）\n\n${ticketRes.enterUrl}\n\n也可在终端直接运行 \`agy-family open${cmd.group ? ` ${cmd.group}` : ''}\` 自动拉起浏览器。`,
      );
    } catch (err) {
      return buildZeroTokenMarkdownResponse(`❌ 无法签发一次性登录票据：${err?.message || err}`);
    }
  }

  const effectiveUrl = cfg?.url || hostCfg?.url || '';
  const { adminKey: effectiveAdminKey } = savedBoardCredentials(effectiveUrl, { host: hostCfg, home });

  if (!cfg?.url || !cfg?.token) {
    if (effectiveUrl && effectiveAdminKey && cmd.kind === 'status') {
      try {
        const board = await fetchBoardSummary({
          url: effectiveUrl,
          period: cmd.period,
          adminKey: effectiveAdminKey,
          fetchFn,
        });
        return buildZeroTokenMarkdownResponse(formatStatusMarkdown(board, { url: effectiveUrl }));
      } catch (err) {
        return buildZeroTokenMarkdownResponse(`❌ 无法拉取家庭组看板（${effectiveUrl}）：${err?.message || err}`);
      }
    }
    return buildZeroTokenMarkdownResponse(
      '尚未加入家庭组。请粘贴家庭组管理员发来的邀请码执行：\n\n`/family join agyfam://join?d=...`',
    );
  }

  if (cmd.kind === 'sync') {
    try {
      const res = syncRunner
        ? await syncRunner({ cfg, fullSync: cmd.fullSync, home })
        : await runHeadlessSync({ cfg, fullSync: cmd.fullSync, home, fetchFn });
      const m = res?.member || {};
      const verNotice = formatInlineVersionNotice({
        localVersion: HOOK_CLIENT_VERSION,
        serverVersion: res?.serverVersion || '',
        minClientVersion: res?.minClientVersion || '',
      });
      const verSuffix = verNotice ? `\n\n${verNotice}` : '';
      if (res?.pausedByAccountMismatch || m.accountStatus === 'mismatch') {
        return buildZeroTokenMarkdownResponse(
          `⏸ **已切换至非家庭组 Google 账号**：本轮对话增量已自动排除免计，不会计入家庭组看板（切回家庭组绑定账号后自动恢复同步）。${verSuffix}`,
        );
      }
      const acctSuffix = m.accountStatus === 'verified' ? ' · `✓ 家庭组号`' : '';
      const quotaDetail = m.quotaStatus === 'pending' ? '个人份额待核对' :
        m.quotaMode === 'subscription'
          ? `本轮周限额估算已用 \`${numSafe(m.quotaUsedPct)}%\`（占总池 \`${numSafe(m.poolUsedPct)}%\` / 分配份额 \`${numSafe(m.quotaPct ?? 100)}%\` · 今日参考 \`${fmtUsd(m.dailyUsedUsd)}\`）`
          : `今日占比 \`${numSafe(m.sharePct)}%\`（分配份额 \`${numSafe(m.quotaPct ?? 100)}%\` · 参考 \`${fmtUsd(m.dailyUsedUsd)}\`）`;
      const lockSuffix = isEffectiveLockActive(m.lock, now)
        ? `\n\n🔒 **客户端锁定生效中**：${m.lock.source === 'manual' ? '管理员已手动锁定' : '已触发超额自动锁定'}${m.lock.reason ? `（${sanitizeMdInline(m.lock.reason, 120)}）` : ''}。`
        : '';
      return buildZeroTokenMarkdownResponse(
        `✅ 同步完成（${cmd.fullSync ? '全量' : '增量'} \`${numSafe(res?.acceptedBuckets)}\` 桶）· **${sanitizeMdInline(m.name || cfg.memberName || '本人', 40)}**${acctSuffix} ${quotaDetail}${lockSuffix}${verSuffix}`,
      );
    } catch (err) {
      if (isVersionBlockedError(err)) {
        const notice = formatInlineVersionNotice({
          localVersion: HOOK_CLIENT_VERSION,
          serverVersion: err?.serverVersion || '',
          minClientVersion: err?.minClientVersion || '',
          blockedByMinVersion: true,
        });
        if (notice) return buildZeroTokenMarkdownResponse(notice);
      }
      return buildZeroTokenMarkdownResponse(`❌ 同步失败：${err?.message || err}`);
    }
  }

  // Default: /family [today|7d|cycle|30d]
  try {
    const board = await fetchBoardSummary({
      url: cfg.url,
      period: cmd.period,
      viewKey: cfg.viewKey || '',
      token: cfg.token || '',
      adminKey: effectiveAdminKey,
      fetchFn,
    });
    const lastRes = readJsonSafe(lastResPath);
    return buildZeroTokenMarkdownResponse(formatStatusMarkdown(board, { ...cfg, _lastRes: lastRes }));
  } catch (err) {
    return buildZeroTokenMarkdownResponse(`❌ 无法拉取家庭组看板（${cfg.url}）：${err?.message || err}`);
  }
}

export function runHeadlessSync(options) {
  return withClientSyncLock(options.home || homedir(), () => uploadHeadless(options));
}

async function uploadHeadless({ cfg, fullSync = false, home = homedir(), fetchFn = globalThis.fetch, lookbackDays = 31 } = {}) {
  const dir = clientConfigDir(home);
  const cfgPath = join(dir, 'client.json');
  const scanCachePath = join(dir, 'scan-cache.json');
  const syncedHashesPath = join(dir, 'synced-hashes.json');
  const accountLedgerPath = join(dir, 'account-ledger.json');
  const lastPayloadPath = join(dir, 'last-payload.json');
  const lastResPath = join(dir, 'last-result.json');

  const deviceId = getOrCreateSharedDeviceId({ home, fallbackId: cfg.deviceId });
  await maybeRefreshSyncBinding(cfg, home, deviceId, fetchFn);
  const cache = readJsonSafe(scanCachePath);
  const prevHashes = readJsonSafe(syncedHashesPath);
  const prevLedger = readJsonSafe(accountLedgerPath);

  const { payload, scan, nextSyncedHashes, nextAccountLedger } = await buildSyncPayload({
    deviceId,
    clientKind: 'cli',
    clientVersion: HOOK_CLIENT_VERSION,
    home,
    fileCache: cache,
    syncedHashes: prevHashes,
    expectedEmailHash: cfg.expectedEmailHash || '',
    accountLedger: prevLedger,
    trustHostedSources: Boolean(cfg.trustHostedSources),
    fullSync,
    lookbackDays,
    forcePersonalQuota: true,
  });
  if (!scan.supported) {
    throw new Error('Local SQLite reader unavailable (requires Node.js >= 22.13).');
  }
  assertCurrentClient(cfg, home);
  if (scan.readFailed) throw new Error('对话数据库未完整读取，等待重试。');
  writeJsonAtomic(scanCachePath, scan.nextCache, 0o600);
  if (nextAccountLedger) {
    writeJsonAtomic(accountLedgerPath, nextAccountLedger, 0o600);
  }
  writeJsonAtomic(lastPayloadPath, payload, 0o600);

  let res;
  try {
    res = await pushClientSync({ cfg, payload, nextSyncedHashes, home, fetchFn, assertCurrent: () => assertCurrentClient(cfg, home) });
  } catch (err) {
    if (isVersionBlockedError(err)) {
      recordVersionBlockResult({ home, err });
    }
    throw err;
  }
  assertCurrentClient(cfg, home);
  writeJsonAtomic(lastResPath, res, 0o600);
  if (res?.member?.lock && typeof res.member.lock === 'object') {
    writeJsonAtomic(
      join(dir, 'lock-state.json'),
      {
        url: cfg.url,
        memberId: res.member.id || cfg.memberId || null,
        checkedAt: Number(res.syncedAt) || Date.now(),
        syncedAt: Number(res.syncedAt) || Date.now(),
        lock: res.member.lock,
        quotaMode: res.member.quotaMode,
        quotaStatus: res.member.quotaStatus,
        quotaUsedPct: res.member.quotaUsedPct,
        poolUsedPct: res.member.poolUsedPct,
        quotaPct: res.member.quotaPct,
        resetAt: res.member.resetAt || res.member.lock?.until || null,
        capStatus: res.member.capStatus,
        capReason: res.member.capReason,
      },
      0o600,
    );
  }
  rememberServerSyncInterval({ home, intervalSeconds: res?.syncIntervalSeconds });
  if (res.usageSyncComplete) noteAutoSyncCompleted({ home });

  if (res?.member) {
    const existing = readJsonSafe(cfgPath) || cfg;
    const prevExpected = normalizeSha256Hex(existing.expectedEmailHash || cfg.expectedEmailHash || '');
    const serverExpected = normalizeSha256Hex(res.member.expectedEmailHash || '');
    // Refuse silent downgrade from an already-bound family account to unbound (`""`).
    // Unbinding requires an explicit `agy-family join` with a new invite.
    const nextExpected = serverExpected || prevExpected;
    const bindingChanged = Boolean(serverExpected && prevExpected && serverExpected !== prevExpected);
    if (
      (res.member.id && cfg.memberId !== res.member.id) ||
      nextExpected !== prevExpected
    ) {
      if (bindingChanged) {
        rmSync(accountLedgerPath, { force: true });
        rmSync(syncedHashesPath, { force: true });
      }
      writeJsonAtomic(
        cfgPath,
        {
          ...existing,
          deviceId,
          memberId: res.member.id || existing.memberId,
          memberName: res.member.name || existing.memberName || '',
          expectedEmailHash: nextExpected,
        },
        0o600,
      );
    }
  }
  return res;
}

export function handleStop({ home = homedir(), executable = process.execPath, cliPath, spawnFn = spawn } = {}) {
  try {
    const cfg = readJsonSafe(join(clientConfigDir(home), 'client.json'));
    if (!cfg?.url || !cfg?.token || !cliPath) return {};

    if (inspectAntigravityIntegration({ home }).hookEnabled) {
      wakePendingSync({ home, cfg, cliPath, executable, spawnFn, enqueue: true });
    }
  } catch {
    // Always fail open so Stop hooks never disrupt the user's conversation.
  }
  return {};
}
