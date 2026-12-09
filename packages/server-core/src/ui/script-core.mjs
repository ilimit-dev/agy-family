// Client i18n dictionary, reactive state, formatters, guide modal, skeleton, and fetchBoard.

import { renderVersionReports } from './version-recovery.mjs';
import { safeVersion } from '../../../core/src/version-recovery.mjs';
import { formatPendingWindow } from '../../../core/src/quota-display.mjs';

export function renderScriptCore() {
  return `const safeVersion = ${safeVersion.toString()};
const renderVersionReports = ${renderVersionReports.toString()};
document.addEventListener('click', async (event) => {
  const button = event.target.closest('[data-recovery-copy]');
  if (!button) return;
  try {
    await copyText(button.dataset.recoveryCopy);
    showToast(lang === 'zh' ? '已复制' : 'Copied');
  } catch {
    showToast(lang === 'zh' ? '复制失败' : 'Copy failed', 'err');
  }
});
const formatPendingWindow = ${formatPendingWindow.toString()};
const I18N = {
  zh: {
    today: '今日', week: '近 7 天', cycle: '本周期', days30: '30 天',
    srcAll: '全部', srcIde: '桌面 IDE', chart24h: '24 小时', chartDaily: '按日走势',
    guideBtn: '加入指南', admin: '家庭组管理', exportCsv: '导出 CSV', lock: '锁定退出',
    heroSpend: '家庭组总用量', kpiQuota: '配额状态', kpiCache: '缓存命中与端侧', kpiMaster: '主号订阅额度', bindMasterLink: '立即同步',
    membersPanelTitle: '成员配额与已上报用量',
    colMember: '家庭成员', colCap: '分配份额与进度', colUsd: '已上报用量占比', colTokens: 'Tokens / 轮次', colMix: '主要模型与端',
    reportedShareHelp: '按当前筛选范围内已上报用量的参考费用计算。',
    hourlyTitle: '最近 24 小时用量占比节律',
    modelTitle: '模型使用占比', modelSub: '三级缓存定价 · 金额仅作参考',
    pricingTierLbl: '三级缓存定价（自定义 → models.dev / LiteLLM 24h 缓存 → 内置兜底）',
    syncPricingBtn: '同步最新定价',
    privacyNote: '隐私承诺：客户端仅只读扫描本地 SQLite 数值元数据，绝不上传 Prompt、代码、文件路径或 Google 凭据。',
    ok: '份额内', warn: '略超份额', over: '超出份额', online: '在线', offline: '离线', never: '尚未同步',
    adminPanel: '家庭组管理', unlockHead: '解锁家庭组管理控制台',
    adminKeyLbl: '输入部署时生成的管理员密钥 (AGY_FAMILY_ADMIN_KEY)', unlock: '解锁控制台',
    tabMembers: '家庭成员', tabMaster: '主号订阅', tabRules: '配额与规则', tabNotify: '通知设置', tabAudit: '防篡改审计',
    addMember: '添加家庭成员', name: '成员姓名 / 昵称', roleLbl: '家庭组角色', roleMember: '家庭成员', roleManager: '主号（家庭组管理员）',
    roleManagerShort: '主号', color: '标识色',
    quotaPctLbl: '配额比例 (%) · 留空自动均分',
    emailLbl: '家庭组 Google 邮箱（选填 · 默认在看板展示，可在规则中开启脱敏遮挡；切其他号自动免计）',
    acctVerified: '✓ 家庭组号', acctMismatch: '非家庭组号 · 免计', acctPending: '待核验',
    genInvite: '创建成员并生成邀请码', memberList: '已添加成员',
    masterQuotaHead: '主号实时订阅额度', clearMasterQuota: '清除记录',
    masterQuickSyncHead: '立即同步订阅额度', copyCmd: '复制',
    rulesNote: '遵循 Google 家庭组规则（最多 6 人：1 位主号 + 最多 5 位家庭成员）。成员总额 100%：支持手动指定单人比例，未指定成员自动继承剩余份额；限额随主号周额度重置自动归零，历史用量永久保留。',
    boardNameLbl: '家庭组看板名称', accessModeLbl: '看板访问权限',
    overQuotaActionLbl: '超额客户端管控策略（IDE / App / CLI 生效）',
    overQuotaActionHint: '仅作用于家庭组绑定账号（切个人号自动放行、主号/管理员默认豁免）；绕过本地拦截继续消耗将触发 lock.bypassed 高危告警。',
    maskEmailLbl: '页面邮箱显示', maskIpLbl: '页面 IP 显示',
    warnPct: '份额预警比例 (%)', offlineHrs: '离线判定 (h)',
    syncIntervalLbl: '组员同步间隔（秒）',
    syncIntervalHintLbl: '同步说明',
    syncIntervalHint: 'Stop hook 与 sync --watch 共用（最低 15 秒）。用量和订阅额度同一次上传，未同步前默认 180 秒。',
    tzLbl: '统计时区',
    viewKeyLbl: '家庭组查看密码（留空则公开，新邀请码自动携带）',
    minClientVerLbl: '最低客户端版本门禁（留空不限制 · 防降级绕过检测）',
    notifySubhead: '群通知（Webhook）', webhookTypeLbl: '平台',
    notifyIntro: '配置飞书、钉钉、企业微信、Telegram、Discord 或自定义 HTTPS Webhook，在成员配额预警/超额、主号周额度偏低、成员离线或触发防篡改告警时自动推送群通知。',
    saveNotify: '保存通知设置',
    integrityTitle: '防篡改审计与离线巡检', checkOffline: '立即检查离线', clearIntegrity: '清空记录',
    alertsTitle: '近期通知记录',
    save: '保存配置', testWebhook: '发送测试通知', edit: '编辑', pause: '停用', resume: '恢复',
    lockMember: '锁定', unlockMember: '解锁', lockedTag: '已锁定', autoLockedTag: '自动锁定', exemptTag: '已豁免',
    lockModeLbl: '客户端锁定状态', lockReasonLbl: '锁定原因（选填，将展示给成员）',
    rotate: '重置码', del: '移除', saveMember: '保存', cancel: '取消',
    copyInvite: '复制邀请码', copied: '已复制', pausedTag: '已停用',
    guideTitle: '30 秒加入家庭组（零隐私泄露）',
  },
  en: {
    today: 'Today', week: '7 days', cycle: 'Cycle', days30: '30 days',
    srcAll: 'All', srcIde: 'IDE', chart24h: '24h', chartDaily: 'Daily',
    guideBtn: 'How to join', admin: 'Manage family', exportCsv: 'Export CSV', lock: 'Lock',
    heroSpend: 'Family group usage', kpiQuota: 'Quota status', kpiCache: 'Cache & clients', kpiMaster: 'Master subscription', bindMasterLink: 'Sync now',
    membersPanelTitle: 'Member quotas & reported usage',
    colMember: 'Family member', colCap: 'Quota & progress', colUsd: 'Share of reported usage', colTokens: 'Tokens / steps', colMix: 'Primary model & client',
    reportedShareHelp: 'Calculated from the reference cost of usage reported in this view.',
    hourlyTitle: '24-hour usage share rhythm',
    modelTitle: 'Model usage share', modelSub: '3-tier pricing · USD as ref',
    pricingTierLbl: '3-Tier Pricing (Custom → models.dev / LiteLLM 24h cache → Built-in)',
    syncPricingBtn: 'Sync live pricing',
    privacyNote: 'Privacy guarantee: clients read only numeric SQLite stats — zero prompts, code, paths, or Google tokens leave your device.',
    ok: 'Balanced', warn: 'Above share', over: 'Over share', online: 'Online', offline: 'Offline', never: 'No sync yet',
    adminPanel: 'Family manager', unlockHead: 'Unlock Family Group Console',
    adminKeyLbl: 'Enter your manager secret (AGY_FAMILY_ADMIN_KEY)', unlock: 'Unlock console',
    tabMembers: 'Members', tabMaster: 'Master quota', tabRules: 'Quotas & rules', tabNotify: 'Notifications', tabAudit: 'Integrity audit',
    addMember: 'Add family member', name: 'Name', roleLbl: 'Role', roleMember: 'Family member', roleManager: 'Master (Family Manager)',
    roleManagerShort: 'Master', color: 'Color',
    quotaPctLbl: 'Quota share (%) · blank = auto-equal',
    emailLbl: 'Family Google email (optional · shown on board unless masking is enabled; skips non-family accounts)',
    acctVerified: '✓ Family acct', acctMismatch: 'Other acct · paused', acctPending: 'Acct pending',
    genInvite: 'Add member & generate invite', memberList: 'Current members',
    masterQuotaHead: 'Live Master Subscription Quota', clearMasterQuota: 'Clear',
    masterQuickSyncHead: 'Sync Quota Now', copyCmd: 'Copy',
    rulesNote: 'Follows Google Family Group rules (up to 6: 1 master + 5 members). Total share is 100%: pin custom % per member and unassigned members auto-inherit the remainder; limits auto-reset with the master weekly quota while usage history stays recorded.',
    boardNameLbl: 'Board title', accessModeLbl: 'Board access mode',
    overQuotaActionLbl: 'Over-quota client enforcement (IDE / App / CLI)',
    overQuotaActionHint: 'Applies only to bound family accounts (personal accounts pass through; manager is exempt from auto-lock). Continuing usage while locked raises a lock.bypassed alert.',
    maskEmailLbl: 'Board email visibility', maskIpLbl: 'Board IP visibility',
    warnPct: 'Share warn %', offlineHrs: 'Offline hours',
    syncIntervalLbl: 'Member sync interval (seconds)',
    syncIntervalHintLbl: 'Sync interval',
    syncIntervalHint: 'Shared by Stop hook and sync --watch (min 15s). Usage and quota upload together; 180s until synced.',
    tzLbl: 'Timezone',
    viewKeyLbl: 'Family group view key (optional; auto-carried in new invites)',
    minClientVerLbl: 'Minimum client version gate (blank = unrestricted · blocks downgraded clients)',
    notifySubhead: 'Group notifications (Webhook)', webhookTypeLbl: 'Platform',
    notifyIntro: 'Configure Feishu, DingTalk, WeCom, Telegram, Discord, or a custom HTTPS webhook to receive quota warnings, low master quota alerts, offline reminders, and integrity events.',
    saveNotify: 'Save notification settings',
    integrityTitle: 'Integrity audit & offline check', checkOffline: 'Check offline now', clearIntegrity: 'Clear log',
    alertsTitle: 'Recent alerts',
    save: 'Save changes', testWebhook: 'Send test alert', edit: 'Edit', pause: 'Pause', resume: 'Resume',
    lockMember: 'Lock', unlockMember: 'Unlock', lockedTag: 'Locked', autoLockedTag: 'Auto-locked', exemptTag: 'Exempt',
    lockModeLbl: 'Client lock status', lockReasonLbl: 'Lock reason (optional, shown to member)',
    rotate: 'Rotate', del: 'Remove', saveMember: 'Save', cancel: 'Cancel',
    copyInvite: 'Copy invite', copied: 'Copied', pausedTag: 'Paused',
    guideTitle: 'Join family group in 30 seconds',
  },
};

let lang = localStorage.getItem('agf_lang') || (navigator.language?.startsWith('zh') ? 'zh' : 'en');
let theme = localStorage.getItem('agf_theme') || 'light';
let period = 'today';
let customFrom = '';
let customTo = '';
let boardTzOffsetMin = 480;
let calYear = new Date().getFullYear();
let calMonth = new Date().getMonth();
let draftFrom = '';
let draftTo = '';
let hoverDay = '';
let sourceFilter = 'all';
let sortKey = 'usd';
let sortDir = 'desc';
let chartMode = 'hourly';
let chartModeManual = false;
let lastBoardData = null;
let adminKey = '';
try { sessionStorage.removeItem('agf_admin_key'); } catch {}
let isAdminSession = false;
function hasAdminAuth() {
  return Boolean(adminKey || isAdminSession);
}
let expandedMemberId = null;
let focusedMemberDetail = null;
let pinnedD7ByMember = {};
let latestInviteUri = '';
let adminMembersCache = [];
let adminPricingTable = [];
let adminCustomPricing = {};
let adminServerVersion = '';
let boardServerVersion = '';
let editingPriceId = '';
function compareSemver(a, b) {
  const pa = String(a || '').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b || '').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i++) {
    const da = pa[i] || 0;
    const db = pb[i] || 0;
    if (da !== db) return da < db ? -1 : 1;
  }
  return 0;
}
function renderClientVersionTag(kind, version, serverVer, opts) {
  const ver = String(version || '').trim();
  const kindLabel = kind === 'extension'
    ? (lang === 'zh' ? '插件' : 'IDE')
    : kind === 'cli'
      ? 'CLI'
      : '';
  if (!ver) {
    if (opts && opts.showUnknown) {
      return '<span class="ntag ntag-ver mono" style="opacity:.72" title="' + esc(lang === 'zh' ? '旧版本客户端尚未上报版本号，建议升级' : 'Version not reported by older client') + '">' + esc((kindLabel ? kindLabel + ' ' : '') + (lang === 'zh' ? '旧版' : 'old')) + '</span>';
    }
    return '';
  }
  const refVer = serverVer || boardServerVersion || adminServerVersion || '';
  const isOutdated = Boolean(refVer && compareSemver(ver, refVer) < 0);
  const txt = (kindLabel ? kindLabel + ' ' : '') + 'v' + ver + (isOutdated ? (lang === 'zh' ? ' 旧版' : ' old') : '');
  const tip = isOutdated
    ? (lang === 'zh'
        ? '当前 ' + (kindLabel || '客户端') + ' v' + ver + '，服务端已是 v' + refVer + '（可执行 agy-family update 一键更新）'
        : 'Running ' + (kindLabel || 'client') + ' v' + ver + '; server is v' + refVer + ' (run agy-family update)')
    : (lang === 'zh'
        ? '当前 ' + (kindLabel || '客户端') + ' 版本 v' + ver + (refVer ? '（已是最新）' : '')
        : 'Client ' + (kindLabel || '') + ' v' + ver + (refVer ? ' (latest)' : ''));
  return '<span class="ntag ' + (isOutdated ? 'ntag-warn' : 'ntag-ver') + ' mono" title="' + esc(tip) + '">' + esc(txt) + '</span>';
}
let lastBoardMembers = {};
let pendingAdminTab = '';
let currentAdminTab = 'members';
// Cursor DESIGN.md signature AI-timeline pastel palette for in-product visualizations
const CURSOR_TIMELINE_COLORS = ['#dfa88f', '#9fc9a2', '#9fbbe0', '#c0a8dd', '#c08532', '#a09c92'];

const searchParams = new URLSearchParams(location.search);
const searchKey = searchParams.get('key');
let urlKey = searchKey || localStorage.getItem('agf_view_key') || '';
if (searchKey) {
  localStorage.setItem('agf_view_key', searchKey);
  searchParams.delete('key');
  const nextQs = searchParams.toString();
  try {
    history.replaceState(null, '', location.pathname + (nextQs ? '?' + nextQs : '') + location.hash);
  } catch {}
}

const hashMeMatch = (location.hash || '').match(/me=([^&]+)/);
let myMemberId = hashMeMatch ? decodeURIComponent(hashMeMatch[1]) : (localStorage.getItem('agf_me_id') || '');
if (hashMeMatch) localStorage.setItem('agf_me_id', myMemberId);

function viewHeaders() {
  return urlKey ? { 'X-View-Key': urlKey } : {};
}

function applyTheme() {
  document.documentElement.dataset.theme = theme;
  const tb = document.getElementById('themeBtn');
  if (tb) {
    tb.innerHTML = theme === 'dark'
      ? '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="4.2" stroke="currentColor" stroke-width="1.8"/><path d="M12 2.8V5M12 19V21.2M4.8 4.8L6.4 6.4M17.6 17.6L19.2 19.2M2.8 12H5M19 12H21.2M4.8 19.2L6.4 17.6M17.6 6.4L19.2 4.8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>'
      : '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M20.2 14.5A8.2 8.2 0 0 1 9.5 3.8A8.5 8.5 0 1 0 20.2 14.5Z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>';
  }
}
applyTheme();

const t = (k) => (I18N[lang] && I18N[lang][k]) || I18N.en[k] || k;
const esc = (s) => String(s ?? '').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const fmtUsd = (n) => '$' + (Number(n) || 0).toFixed(2);
const fmtPct = (pct, val) => (Number(val) > 0 && Number(pct) < 0.1 ? '<0.1%' : (Number(pct) || 0) + '%');
const fmtMoney = (n, cur) => {
  const sym = { USD: '$', CNY: '¥', EUR: '€', JPY: '¥' }[cur || 'USD'] || '$';
  const v = Number(n) || 0;
  return sym + (cur === 'JPY' ? Math.round(v) : v.toFixed(2));
};
const fmtTok = (n) => {
  n = Number(n) || 0;
  if (n >= 1e9) return (n / 1e9).toFixed(2) + 'B';
  if (n >= 1e6) return (n / 1e6).toFixed(2) + 'M';
  if (n >= 1e3) return (n / 1e3).toFixed(1) + 'k';
  return String(n);
};
const fmtAgo = (ts) => {
  if (!ts) return t('never');
  const diff = Math.max(0, Date.now() - ts);
  const m = Math.floor(diff / 60000);
  if (m < 1) return lang === 'zh' ? '刚刚' : 'just now';
  if (m < 60) return lang === 'zh' ? m + ' 分钟前' : m + 'm ago';
  const h = Math.floor(m / 60);
  if (h < 24) return lang === 'zh' ? h + ' 小时前' : h + 'h ago';
  const d = Math.floor(h / 24);
  return lang === 'zh' ? d + ' 天前' : d + 'd ago';
};

let toastTimer = null;
function showToast(message, kind = 'ok') {
  const box = document.getElementById('toast');
  const txt = document.getElementById('toastText');
  if (!box || !txt) return;
  txt.textContent = message;
  box.className = 'toast show' + (kind === 'err' ? ' err' : '');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    box.classList.remove('show');
  }, 2400);
}

async function copyText(str) {
  if (navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(str);
      return true;
    } catch {
      // Fall through to legacy textarea selection copy.
    }
  }
  const ta = document.createElement('textarea');
  ta.value = str;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.top = '-9999px';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.focus();
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } finally {
    document.body.removeChild(ta);
  }
  if (!ok) throw new Error('Clipboard unavailable');
  return true;
}

function updateAdminHeaderTitle() {
  const map = { members: 'tabMembers', master: 'tabMaster', rules: 'tabRules', notify: 'tabNotify', audit: 'tabAudit' };
  const el = document.getElementById('adminActiveTitle');
  if (el) el.textContent = hasAdminAuth() ? t(map[currentAdminTab] || 'adminPanel') : t('adminPanel');
}

function fmtResetCountdown(ms) {
  if (!ms || !Number.isFinite(Number(ms)) || Number(ms) <= 0) return '';
  const mins = Math.ceil(Number(ms) / 60000);
  if (mins < 60) return mins + 'm';
  const h = Math.floor(mins / 60);
  const remM = mins % 60;
  if (h < 24) return remM > 0 ? h + 'h' + remM + 'm' : h + 'h';
  const d = Math.floor(h / 24);
  const remH = h % 24;
  return remH > 0 ? d + 'd' + remH + 'h' : d + 'd';
}

function fmtResetTimeShort(resetAtMs, withDate) {
  if (!resetAtMs || !Number.isFinite(Number(resetAtMs))) return '';
  const dt = new Date(Number(resetAtMs));
  const hh = String(dt.getHours()).padStart(2, '0');
  const mm = String(dt.getMinutes()).padStart(2, '0');
  if (!withDate) return hh + ':' + mm;
  return (dt.getMonth() + 1) + '/' + dt.getDate() + ' ' + hh + ':' + mm;
}

function mqHealthCls(pct) {
  if (pct === null || pct === undefined) return '';
  const n = Number(pct);
  if (n <= 0.5) return 'limited';
  if (n <= 20) return 'low';
  return 'ok';
}

function applyI18n() {
  document.getElementById('langBtn').textContent = lang === 'zh' ? 'EN' : '中文';
  document.querySelector('th.col-share').title = t('reportedShareHelp');
  document.querySelectorAll('[data-i18n]').forEach((el) => {
    const k = el.getAttribute('data-i18n');
    if (I18N[lang][k]) el.textContent = I18N[lang][k];
  });
  const pt = document.getElementById('rangePresetsTitle');
  if (pt) pt.textContent = lang === 'zh' ? '快捷范围' : 'Presets';
  const yb = document.getElementById('presetYesterdayBtn');
  if (yb) yb.textContent = lang === 'zh' ? '昨日' : 'Yesterday';
  const ab = document.getElementById('calApplyBtn');
  if (ab) ab.textContent = lang === 'zh' ? '应用' : 'Apply';
  const tpBtn = document.getElementById('togglePricingEditorBtn');
  if (tpBtn) tpBtn.textContent = lang === 'zh' ? '查看 / 自定义单价' : 'View / Edit rates';
  const advSum = document.getElementById('advancedRulesSummary');
  if (advSum) advSum.textContent = lang === 'zh' ? '高级设置（时区 / 预警 / 离线 / 最低版本门禁 / 查看密码）' : 'Advanced (Timezone / Warn / Offline / Min Version / View Key)';
  const mqDesc = document.getElementById('masterCliGuideDesc');
  if (mqDesc) {
    mqDesc.textContent = lang === 'zh'
      ? '已加入家庭组的成员（桌面 IDE 与 CLI 通用）会在每次自动同步时随用量一并上传 5h / 每周订阅余量，并按「配额与规则」中的同步间隔自动刷新。如需立刻强制刷新并上传，在任意已加入电脑运行：'
      : 'Enrolled members (Desktop IDE & CLI) automatically upload 5h / weekly subscription quota on each sync at the board sync interval. To force an immediate refresh right now, run on any enrolled machine:';
  }
  const arSel = document.getElementById('autoRefreshSelect');
  if (arSel) {
    arSel.title = lang === 'zh' ? '页面自动刷新间隔' : 'Auto-refresh interval';
    arSel.setAttribute('aria-label', arSel.title);
    const offOpt = arSel.querySelector('option[value="0"]');
    if (offOpt) offOpt.textContent = lang === 'zh' ? '关闭' : 'Off';
  }
  const rfBtn = document.getElementById('refreshBtn');
  if (rfBtn) rfBtn.title = lang === 'zh' ? '立即刷新' : 'Refresh now';
  const updLine = document.getElementById('updatedLine');
  if (updLine) {
    updLine.title = lang === 'zh'
      ? '页面最后拉取时间（成员端数据按「配额与规则」中的同步间隔上报）'
      : 'Last board refresh time (member devices upload on the configured sync interval)';
  }
  syncCustomSelects();
  updateRangeTriggerLabel(lastBoardData?.window || null);
  updateAdminHeaderTitle();
  syncDisplayedVersion(boardServerVersion || adminServerVersion || '0.6.54');
  renderGuideBody();
}

function syncDisplayedVersion(ver) {
  const clean = String(ver || '').replace(/^v/i, '').trim() || '0.6.54';
  const badge = document.getElementById('boardVersionBadge');
  if (badge) {
    badge.textContent = 'v' + clean;
    badge.title = lang === 'zh'
      ? '当前版本 v' + clean + ' · 点击查看成员更新方式'
      : 'Current version v' + clean + ' · Click for upgrade guide';
  }
  const foot = document.getElementById('footerVersion');
  if (foot) foot.textContent = 'agy-family v' + clean + ' · MIT';
  const sideVer = document.getElementById('adminSidebarVersion');
  if (sideVer) sideVer.textContent = (lang === 'zh' ? '当前版本 v' : 'Version v') + clean;
}

function renderGuideBody() {
  const el = document.getElementById('guideBody');
  if (!el) return;
  const curVer = String(boardServerVersion || adminServerVersion || '0.6.54').replace(/^v/i, '').trim();
  const upgradeCmd = 'agy-family update';
  if (lang === 'zh') {
    el.innerHTML =
      '<div class="guide-card">' +
        '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">' +
          '<strong>当前版本与一键升级</strong>' +
          '<span class="ntag ntag-good mono">v' + esc(curVer) + '</span>' +
        '</div>' +
        '<div style="color:var(--body);margin-top:6px;line-height:1.6">已加入的成员无需重新填邀请码，终端运行一行命令即可升级到最新版并自动刷新 <code>/family</code> 钩子与额度采集：</div>' +
        '<div style="display:flex;align-items:center;gap:8px;margin-top:8px">' +
          '<div class="code-block mono" style="flex:1;margin:0">' + esc(upgradeCmd) + '</div>' +
          '<button type="button" class="btn" id="copyUpgradeCmdBtn" style="flex-shrink:0">复制</button>' +
        '</div>' +
        '<div style="color:var(--muted);font-size:11.5px;margin-top:6px">管理员如需连同云端看板一起升级，可执行 <code>agy-family update --server</code>。</div>' +
      '</div>' +
      '<div class="guide-card"><strong>统一 CLI 一行接入（Windows / macOS / Linux · 桌面 IDE 与 agy CLI 通用）</strong>' +
      '<div style="color:var(--body);margin-top:6px;line-height:1.6">复制家庭组管理员发来的 1 行命令在终端执行（需 Node.js ≥ 22.13），即可同时托管本机 <strong>Antigravity 桌面版 IDE + agy CLI</strong>，开启对话级自动同步并全局注册 <code>/family</code> 零 Token 指令：</div>' +
      '<div class="code-block mono">npm i -g agy-family &amp;&amp; agy-family join "agyfam://join?d=..."</div>' +
      '<div style="color:var(--muted);font-size:11.5px;margin-top:6px">在桌面 IDE 或 CLI 对话框随时输入 <code>/family</code>、<code>/family 7d</code>、<code>/family open</code>、<code>/family sync</code>、<code>/family audit</code>（0 Token 消耗）。</div></div>' +
      '<div class="guide-card"><strong>隐私承诺与非家庭组号自动免计</strong>' +
      '<div style="color:var(--body);margin-top:6px;line-height:1.6">仅只读扫描本机对话的数值统计（按小时汇总 / 模型 / Token 计数），<strong>绝不上传 Prompt、代码、路径或 Google 凭据</strong>；若管理员绑定了家庭组邮箱 <code>SHA-256</code> 指纹，切到个人/工作号期间产生的用量会自动排除免计。</div></div>';
  } else {
    el.innerHTML =
      '<div class="guide-card">' +
        '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">' +
          '<strong>Current Version &amp; One-Command Upgrade</strong>' +
          '<span class="ntag ntag-good mono">v' + esc(curVer) + '</span>' +
        '</div>' +
        '<div style="color:var(--body);margin-top:6px;line-height:1.6">Existing members keep their credentials and do not need to re-join. Run one command to upgrade and automatically refresh <code>/family</code> hooks &amp; quota sync:</div>' +
        '<div style="display:flex;align-items:center;gap:8px;margin-top:8px">' +
          '<div class="code-block mono" style="flex:1;margin:0">' + esc(upgradeCmd) + '</div>' +
          '<button type="button" class="btn" id="copyUpgradeCmdBtn" style="flex-shrink:0">Copy</button>' +
        '</div>' +
        '<div style="color:var(--muted);font-size:11.5px;margin-top:6px">Managers can run <code>agy-family update --server</code> to upgrade both the CLI and cloud board together.</div>' +
      '</div>' +
      '<div class="guide-card"><strong>Unified One-Line CLI Setup (Windows / macOS / Linux · Desktop IDE &amp; agy CLI)</strong>' +
      '<div style="color:var(--body);margin-top:6px;line-height:1.6">Run the 1-line command from your family manager (requires Node.js ≥ 22.13) to cover both <strong>Antigravity Desktop IDE and agy CLI</strong>, enable per-turn delta sync, and register <code>/family</code> everywhere:</div>' +
      '<div class="code-block mono">npm i -g agy-family &amp;&amp; agy-family join "agyfam://join?d=..."</div>' +
      '<div style="color:var(--muted);font-size:11.5px;margin-top:6px">Type <code>/family</code>, <code>/family 7d</code>, <code>/family open</code>, <code>/family sync</code>, or <code>/family audit</code> anytime in IDE or CLI with 0 tokens.</div></div>' +
      '<div class="guide-card"><strong>Privacy &amp; Non-Family Account Auto-Skip</strong>' +
      '<div style="color:var(--body);margin-top:6px;line-height:1.6">Scans only local read-only SQLite numeric stats — never prompts, code, paths, or credentials. When a family email SHA-256 is bound, switching to any other Google account automatically skips non-family usage.</div></div>';
  }
  document.getElementById('copyUpgradeCmdBtn')?.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(upgradeCmd);
      showToast(lang === 'zh' ? '已复制升级命令' : 'Upgrade command copied');
    } catch {}
  });
}

let hasLoadedBoard = false;
let boardReqSeq = 0;
let detailReqSeq = 0;
let topProgressDoneTimer = null;
let fetchDimTimer = null;

function setTopProgress(loading) {
  const bar = document.getElementById('topProgress');
  if (!bar) return;
  if (topProgressDoneTimer) {
    clearTimeout(topProgressDoneTimer);
    topProgressDoneTimer = null;
  }
  if (loading) {
    bar.classList.remove('finishing');
    bar.classList.add('active');
  } else {
    bar.classList.add('finishing');
    topProgressDoneTimer = setTimeout(() => {
      bar.classList.remove('active', 'finishing');
    }, 220);
  }
}

function buildBoardQueryParams(includeSource) {
  const qs = new URLSearchParams({ period });
  if (period === 'custom' && customFrom) {
    qs.set('from', customFrom);
    qs.set('to', customTo || customFrom);
  }
  if (includeSource && sourceFilter !== 'all') qs.set('source', sourceFilter);
  return qs;
}

function clearTabLoadingSpinners() {
  document.querySelectorAll('.seg-group button.is-tab-loading, .range-trigger.is-tab-loading').forEach((b) => {
    b.classList.remove('is-tab-loading');
  });
}

async function withBtnLoading(btn, fn) {
  if (!btn) return fn();
  if (btn.classList.contains('btn-loading')) return;
  btn.classList.add('btn-loading');
  btn.setAttribute('aria-busy', 'true');
  const prevDisabled = btn.disabled;
  btn.disabled = true;
  try {
    return await fn();
  } finally {
    btn.classList.remove('btn-loading');
    btn.removeAttribute('aria-busy');
    btn.disabled = prevDisabled || btn.dataset.seatFull === '1';
  }
}

function triggerReveal(el) {
  if (!el) return;
  el.classList.remove('agf-reveal');
  void el.offsetWidth;
  el.classList.add('agf-reveal');
}

function renderInitialSkeleton() {
  const hero = document.getElementById('heroTotalUsd');
  if (hero) hero.innerHTML = '<span class="skel" style="width:140px;height:26px"></span>';
  const heroSub = document.getElementById('heroCapContext');
  if (heroSub) heroSub.innerHTML = '<span class="skel" style="width:128px;height:12px"></span>';
  const qMain = document.getElementById('kpiQuotaMain');
  if (qMain) qMain.innerHTML = '<span class="skel" style="width:88px;height:22px;border-radius:999px"></span>';
  const qSub = document.getElementById('kpiQuotaSub');
  if (qSub) qSub.innerHTML = '<span class="skel" style="width:116px;height:12px"></span>';
  const cVal = document.getElementById('kpiCacheVal');
  if (cVal) cVal.innerHTML = '<span class="skel" style="width:78px;height:26px"></span>';
  const cSub = document.getElementById('kpiCacheSub');
  if (cSub) cSub.innerHTML = '<span class="skel" style="width:108px;height:12px"></span>';
  const mBody = document.getElementById('kpiMasterBody');
  if (mBody) mBody.innerHTML = '<div style="display:flex;flex-direction:column;gap:6px;margin-top:4px"><span class="skel" style="width:100%;height:12px"></span><span class="skel" style="width:82%;height:12px"></span></div>';
  const mSub = document.getElementById('kpiMasterSub');
  if (mSub) mSub.innerHTML = '<span class="skel" style="width:98px;height:12px"></span>';

  const tbody = document.getElementById('memberRows');
  if (tbody) {
    tbody.innerHTML = [0, 1].map(() =>
      '<tr>' +
        '<td><div class="member-cell"><span class="skel" style="width:8px;height:8px;border-radius:50%"></span><div><div class="skel" style="width:110px;height:13px;margin-bottom:6px"></div><div class="skel" style="width:74px;height:10px"></div></div></div></td>' +
        '<td><div class="meter-box"><div class="skel" style="width:100%;height:10px;margin-bottom:6px"></div><div class="skel" style="width:100%;height:5px;border-radius:999px"></div></div></td>' +
        '<td class="c"><div class="skel" style="display:block;margin:0 auto 5px;width:46px;height:14px"></div><div class="skel" style="display:block;margin:0 auto;width:64px;height:10px"></div></td>' +
        '<td class="c"><div class="skel" style="display:block;margin:0 auto 5px;width:60px;height:14px"></div><div class="skel" style="display:block;margin:0 auto;width:76px;height:10px"></div></td>' +
        '<td class="c"><div class="skel" style="display:block;margin:0 auto 5px;width:120px;height:13px"></div><div class="skel" style="display:block;margin:0 auto;width:54px;height:10px"></div></td>' +
      '</tr>'
    ).join('');
  }
  const ml = document.getElementById('modelList');
  if (ml) {
    ml.innerHTML = [86, 48].map((w) =>
      '<div class="model-row">' +
        '<div class="model-top"><span class="skel" style="width:124px;height:12px"></span><span class="skel" style="width:74px;height:12px"></span></div>' +
        '<div class="model-bar-bg"><span class="skel" style="width:' + w + '%;height:5px;display:block"></span></div>' +
      '</div>'
    ).join('');
  }
}

let boardInFlight = false;
let boardAbortCtrl = null;
let boardAuthGated = false;

async function fetchBoard(opts) {
  const triggerBtn = opts && opts.triggerBtn ? opts.triggerBtn : null;
  const silent = Boolean(opts && opts.silent);
  if (silent && (boardInFlight || boardAuthGated)) return;
  if (!silent && boardAbortCtrl) {
    try { boardAbortCtrl.abort(); } catch {}
  }
  if (autoRefreshTimer) {
    clearTimeout(autoRefreshTimer);
    autoRefreshTimer = null;
  }

  const seq = ++boardReqSeq;
  const rfBtn = document.getElementById('refreshBtn');
  const dot = document.getElementById('syncDot');
  const shell = document.getElementById('app');
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  let timedOut = false;
  const timeoutId = ctrl ? setTimeout(() => { timedOut = true; try { ctrl.abort(); } catch {} }, 15000) : null;
  boardInFlight = true;
  boardAbortCtrl = ctrl;
  if (dot) dot.classList.add('fetching');

  if (!silent) {
    if (rfBtn) rfBtn.classList.add('spinning');
    setTopProgress(true);
    clearTabLoadingSpinners();
    if (triggerBtn) triggerBtn.classList.add('is-tab-loading');
    if (!hasLoadedBoard) {
      renderInitialSkeleton();
    } else if (shell) {
      if (fetchDimTimer) clearTimeout(fetchDimTimer);
      fetchDimTimer = setTimeout(() => {
        if (seq === boardReqSeq) shell.classList.add('is-fetching');
      }, 80);
    }
  }

  const qs = buildBoardQueryParams(true);
  try {
    const res = await fetch('/api/board?' + qs.toString(), {
      headers: viewHeaders(),
      redirect: 'error',
      credentials: 'same-origin',
      cache: 'no-store',
      ...(ctrl ? { signal: ctrl.signal } : {}),
    });
    if (seq !== boardReqSeq) return;
    if (res.status === 401 || res.status === 429) {
      boardAuthGated = true;
      const errJson = await res.json().catch(() => ({}));
      const authMode = errJson.authMode || 'view-key';
      if (authMode === 'cli-only') {
        const lockSvg = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" style="color:var(--primary);margin-bottom:8px"><rect x="4" y="11" width="16" height="10" rx="2.5" stroke="currentColor" stroke-width="1.7"/><path d="M8 11V7.5a4 4 0 0 1 8 0V11" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>';
        document.getElementById('app').innerHTML =
          '<div class="gate">' + lockSvg +
            '<h2 style="font-size:17px;font-weight:600;margin:0">' + esc(lang === 'zh' ? '仅限家庭组成员访问' : 'Members-only family board') + '</h2>' +
            '<p style="color:var(--body);font-size:12.5px;line-height:1.6;margin:8px 0 14px">' +
              esc(lang === 'zh'
                ? '该看板已启用 CLI 零密码鉴权，无需输入密码。请在已加入家庭组的电脑终端执行：'
                : 'This board uses passwordless CLI authentication. Run the command below on any enrolled device:') +
            '</p>' +
            '<div style="display:flex;align-items:center;gap:8px;margin-bottom:14px">' +
              '<div class="code-block mono" style="flex:1;margin:0;text-align:left">agy-family open</div>' +
              '<button type="button" class="btn btn-primary" id="copyOpenCmdBtn" style="flex-shrink:0">' + esc(lang === 'zh' ? '复制' : 'Copy') + '</button>' +
            '</div>' +
            '<div style="font-size:11.5px;color:var(--muted);margin-bottom:14px">' +
              esc(lang === 'zh'
                ? '或手机临时访问：在电脑运行 agy-family open --link 生成一次性链接。'
                : 'On mobile? Run "agy-family open --link" on desktop for a 5-minute single-use link.') +
            '</div>' +
            '<details class="adv-details" style="text-align:left"><summary>' + esc(lang === 'zh' ? '管理员应急密钥解锁' : 'Manager emergency key unlock') + '</summary>' +
              '<div class="adv-details-body">' +
                '<div class="field"><input id="gateAdminKey" type="password" class="mono" placeholder="adm_..." /></div>' +
                '<button type="button" class="btn btn-sm btn-primary" id="gateAdminUnlockBtn">' + esc(lang === 'zh' ? '验证并进入' : 'Unlock') + '</button>' +
                '<div id="gateAdminErr" class="msg-line" style="color:var(--danger)"></div>' +
              '</div>' +
            '</details>' +
          '</div>';
        document.getElementById('copyOpenCmdBtn')?.addEventListener('click', async () => {
          try {
            await copyText('agy-family open');
            showToast(lang === 'zh' ? '已复制 agy-family open' : 'Copied agy-family open');
          } catch {}
        });
        document.getElementById('gateAdminUnlockBtn')?.addEventListener('click', async () => {
          const btn = document.getElementById('gateAdminUnlockBtn');
          const keyVal = (document.getElementById('gateAdminKey')?.value || '').trim();
          const errEl = document.getElementById('gateAdminErr');
          if (errEl) errEl.textContent = '';
          if (!keyVal) return;
          await withBtnLoading(btn, async () => {
            const r = await fetch('/api/auth/admin-session', {
              method: 'POST',
              credentials: 'same-origin',
              redirect: 'error',
              headers: { 'Content-Type': 'application/json', 'X-Admin-Key': keyVal, 'X-Requested-With': 'agy-family' },
              body: '{}',
            });
            const j = await r.json().catch(() => ({}));
            if (!r.ok) {
              if (errEl) errEl.textContent = j.error || 'Invalid admin key';
              return;
            }
            location.reload();
          });
        });
        document.getElementById('gateAdminKey')?.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') document.getElementById('gateAdminUnlockBtn')?.click();
        });
        return;
      }

      document.getElementById('app').innerHTML =
        '<div class="gate"><h2 style="font-size:16px;font-weight:600">' + esc(lang === 'zh' ? '需要家庭组查看密码' : 'Family group view key required') +
        '</h2><p style="color:var(--body);font-size:12.5px;margin:8px 0 14px">' +
        esc(res.status === 429 ? (errJson.error || 'Too many attempts, please retry shortly.') : (lang === 'zh' ? '该家庭组看板已开启查看密码保护。' : 'This board is protected by a shared view key.')) +
        '</p><div class="field"><input id="vk" type="password" class="mono" placeholder="View Key" /></div>' +
        '<button class="btn btn-primary" id="vkSubmit">' + esc(lang === 'zh' ? '进入看板' : 'Continue') + '</button></div>';
      document.getElementById('vkSubmit').addEventListener('click', () => {
        const v = document.getElementById('vk').value.trim();
        localStorage.setItem('agf_view_key', v);
        location.reload();
      });
      return;
    }
    if (!res.ok) {
      throw new Error('HTTP ' + res.status);
    }
    const data = await res.json();
    if (seq !== boardReqSeq) return;
    boardAuthGated = false;
    if (dot) {
      dot.classList.remove('error');
      dot.title = '';
    }
    if (data.viewer) {
      isAdminSession = Boolean(data.viewer.isAdmin);
      if (data.viewer.memberId && !myMemberId) {
        myMemberId = data.viewer.memberId;
      }
    }
    const isTabOrManual = !silent && hasLoadedBoard;
    hasLoadedBoard = true;
    lastBoardFetchedAt = Date.now();
    lastBoardData = data;
    renderBoard(data);
    if (isTabOrManual) {
      triggerReveal(document.getElementById('memberRows'));
      triggerReveal(document.getElementById('modelList'));
    }
    if (expandedMemberId) {
      loadMemberDetail(expandedMemberId, { silent });
    }
  } catch (err) {
    if (seq === boardReqSeq && (timedOut || err?.name !== 'AbortError')) {
      if (dot) {
        dot.classList.add('error');
        dot.title = lang === 'zh'
          ? '刷新失败（' + (timedOut ? '请求超时' : (err?.message || '网络异常')) + '），将自动重试'
          : 'Refresh failed (' + (timedOut ? 'timeout' : (err?.message || 'network error')) + '), retrying automatically';
      }
    }
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
    if (seq === boardReqSeq) {
      boardInFlight = false;
      if (boardAbortCtrl === ctrl) boardAbortCtrl = null;
      if (dot) dot.classList.remove('fetching');
      if (!silent) {
        if (fetchDimTimer) {
          clearTimeout(fetchDimTimer);
          fetchDimTimer = null;
        }
        if (shell) shell.classList.remove('is-fetching');
        clearTabLoadingSpinners();
        setTopProgress(false);
        if (rfBtn) setTimeout(() => rfBtn.classList.remove('spinning'), 220);
      }
      if (!boardAuthGated) scheduleAutoRefresh();
    }
  }
}
`;
}
