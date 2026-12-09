// Activity chart, integrity event catalog, member drill-down detail, table rendering, and model mix.

export const SCRIPT_BOARD = `function fmtRateShort(r) {
  if (!r) return '';
  const fmtN = (n) => {
    const v = Number(n) || 0;
    return v >= 1 ? (Number.isInteger(v) ? String(v) : String(Math.round(v * 100) / 100)) : String(Math.round(v * 1000) / 1000);
  };
  return '$' + fmtN(r.input) + '/$' + fmtN(r.output) + '/$' + fmtN(r.cacheRead);
}

const seenHostedSources = new Set();
function syncHostedFilterButtons(tb) {
  const hostEl = document.getElementById('sourceFilter');
  if (!hostEl) return;
  for (const key of ['orca', 't3code', 'acp']) {
    if ((tb && tb[key + 'Usd'] > 0) || sourceFilter === key) {
      seenHostedSources.add(key);
    }
    const btn = hostEl.querySelector('button[data-src="' + key + '"]');
    if (btn) btn.hidden = !seenHostedSources.has(key);
  }
}

function sourceParts(sources, pctSuffix = 'Pct') {
  return Object.entries({ desktop: 'IDE', cli: 'CLI', orca: 'Orca', t3code: 'T3 Code', acp: 'ACP' })
    .filter(([key]) => sources?.[key + 'Usd'] > 0)
    .map(([key, label]) => label + ' ' + (sources[key + pctSuffix] || 0) + '%');
}

function updateFocusChip() {
  const chip = document.getElementById('telemetryFocusChip');
  if (!chip) return;
  if (focusedMemberDetail && expandedMemberId === focusedMemberDetail.id) {
    chip.style.display = 'inline-flex';
    chip.textContent = (lang === 'zh' ? '仅看：' : 'Focus: ') + focusedMemberDetail.name + ' ×';
    chip.title = lang === 'zh' ? '点击恢复全家庭组视图' : 'Click to show full family group';
  } else {
    chip.style.display = 'none';
  }
}

function renderActivityChart(d) {
  const svg = document.getElementById('hourlyChart');
  const tip = document.getElementById('chartTip');
  const head = document.getElementById('chartHeading');
  const isDaily = chartMode === 'daily';
  const focus = focusedMemberDetail && expandedMemberId === focusedMemberDetail.id ? focusedMemberDetail : null;
  updateFocusChip();

  document.querySelectorAll('#chartModeTabs button').forEach((b) => {
    b.classList.toggle('active', b.getAttribute('data-mode') === chartMode);
  });

  if (head) {
    if (isDaily) {
      const nDays = ((focus ? focus.daily7d : d.dailyTrend) || []).length || 7;
      if (!focus && d.period === 'custom' && d.window?.fromDate) {
        const sLbl = fmtShortDate(d.window.fromDate);
        const eLbl = fmtShortDate(d.window.toDate || d.window.fromDate);
        head.textContent = lang === 'zh'
          ? (sLbl === eLbl ? sLbl : sLbl + '–' + eLbl) + ' 每日占比走势'
          : 'Daily share (' + (sLbl === eLbl ? sLbl : sLbl + '–' + eLbl) + ')';
      } else {
        head.textContent = lang === 'zh' ? '近 ' + nDays + ' 天每日占比走势' : 'Daily usage share (' + nDays + 'd)';
      }
    } else if (!focus && d.period === 'yesterday') {
      head.textContent = lang === 'zh' ? '昨日 24 小时用量占比节律' : 'Yesterday 24h usage rhythm';
    } else if (!focus && d.period === 'custom' && d.window?.days === 1 && d.window?.fromDate) {
      const sLbl = fmtShortDate(d.window.fromDate);
      head.textContent = lang === 'zh' ? sLbl + ' 24 小时用量占比节律' : sLbl + ' 24h usage rhythm';
    } else {
      head.textContent = t('hourlyTitle');
    }
  }

  const list = focus
    ? (isDaily ? (focus.daily7d || []) : (focus.hourly || []))
    : (isDaily ? (d.dailyTrend || []) : (d.hourly || []));
  if (!list.length) {
    svg.innerHTML = '';
    return;
  }

  const W = 560;
  const H = 150;
  const padL = 38;
  const padR = 8;
  const padT = 12;
  const padB = 22;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const sumUsd = list.reduce((acc, x) => acc + (Number(x.usd) || 0), 0);
  const pctValues = list.map((x) => (x.sharePct !== undefined ? Number(x.sharePct) : (sumUsd > 0 ? Math.round(((Number(x.usd) || 0) / sumUsd) * 1000) / 10 : 0)));
  const rawMaxPct = Math.max(10, ...pctValues);
  const stepUnit = rawMaxPct <= 20 ? 10 : rawMaxPct <= 50 ? 25 : 50;
  const maxPct = Math.min(100, Math.ceil(rawMaxPct / stepUnit) * stepUnit);
  const offsetMs = (d.rules?.timezoneOffsetMin || 0) * 60000;
  const slotW = plotW / list.length;
  const barW = Math.max(5, Math.min(28, slotW - (list.length > 16 ? 4 : 9)));
  const tickStep = list.length <= 8 ? 1 : list.length <= 16 ? 2 : list.length <= 24 ? 4 : 5;

  const parts = [];
  [0, 0.5, 1].forEach((ratio) => {
    const y = padT + plotH * (1 - ratio);
    const val = maxPct * ratio;
    const lbl = val === 0 ? '0%' : (Number.isInteger(val) ? val : val.toFixed(1)) + '%';
    parts.push('<line x1="' + padL + '" y1="' + y.toFixed(1) + '" x2="' + (W - padR) + '" y2="' + y.toFixed(1) + '" stroke="' + (ratio === 0 ? 'var(--hairline-strong)' : 'var(--hairline)') + '" stroke-width="1" ' + (ratio > 0 ? 'stroke-dasharray="2 3"' : '') + '/>');
    parts.push('<text x="' + (padL - 6) + '" y="' + (y + 3.5).toFixed(1) + '" text-anchor="end" font-family="var(--font-mono)" font-size="10" fill="var(--muted)">' + esc(lbl) + '</text>');
  });

  list.forEach((item, i) => {
    const pctVal = pctValues[i] || 0;
    const x = padL + i * slotW + (slotW - barW) / 2;
    const bh = item.usd > 0 ? Math.max(4, (pctVal / maxPct) * plotH) : 2;
    const y = padT + plotH - bh;
    const lbl = isDaily
      ? item.label
      : String(new Date(item.hourMs + offsetMs).getUTCHours()).padStart(2, '0') + ':00';

    const byMem = !focus && Array.isArray(item.byMember) && item.byMember.length > 0 ? item.byMember : null;
    let barRects = '';
    let memTip = '';
    if (item.usd > 0 && byMem) {
      let curBottom = padT + plotH;
      const segTotal = byMem.reduce((acc, bm) => acc + (Number(bm.usd) || 0), 0) || item.usd;
      barRects = byMem.map((bm, bi) => {
        const sh = bi === byMem.length - 1
          ? Math.max(1.5, curBottom - y)
          : Math.max(1.5, (Number(bm.usd || 0) / segTotal) * bh);
        const sy = Math.max(y, curBottom - sh);
        curBottom = sy;
        return '<rect class="h-bar-rect" x="' + x.toFixed(1) + '" y="' + sy.toFixed(1) + '" width="' + barW.toFixed(1) + '" height="' + Math.max(1.5, sh).toFixed(1) + '" rx="' + (bi === byMem.length - 1 ? '2' : '0') + '" fill="' + esc(bm.color || 'var(--ink)') + '" fill-opacity="0.88"/>';
      }).join('');
      memTip = byMem.slice(0, 3).map((bm) => bm.name + ' ' + fmtUsd(bm.usd)).join(' / ');
    } else {
      const fill = item.usd > 0 ? (focus ? esc(focus.color || 'var(--primary)') : 'var(--ink)') : 'var(--surface-strong)';
      const opacity = item.usd > 0 ? '0.86' : '1';
      barRects = '<rect class="h-bar-rect" x="' + x.toFixed(1) + '" y="' + y.toFixed(1) + '" width="' + barW.toFixed(1) + '" height="' + bh.toFixed(1) + '" rx="2" fill="' + fill + '" fill-opacity="' + opacity + '"/>';
    }

    parts.push(
      '<g class="h-bar-g" data-lbl="' + esc(lbl) + '" data-pct="' + pctVal + '" data-usd="' + item.usd + '" data-tok="' + (item.tokens || 0) + '" data-steps="' + (item.steps || 0) + '" data-mem="' + esc(memTip) + '">' +
        '<rect x="' + (padL + i * slotW).toFixed(1) + '" y="' + padT + '" width="' + slotW.toFixed(1) + '" height="' + plotH + '" fill="transparent" style="cursor:pointer"/>' +
        barRects +
      '</g>'
    );
    if (i % tickStep === 0 || i === list.length - 1) {
      parts.push('<text x="' + (x + barW / 2).toFixed(1) + '" y="' + (H - 4) + '" text-anchor="middle" font-family="var(--font-mono)" font-size="10" fill="var(--muted)">' + esc(lbl) + '</text>');
    }
  });

  svg.innerHTML = parts.join('');
  svg.classList.remove('chart-pop');
  void svg.offsetWidth;
  svg.classList.add('chart-pop');
  svg.onmousemove = (e) => {
    const g = e.target.closest('.h-bar-g');
    if (!g) return;
    const lbl = g.getAttribute('data-lbl');
    const pct = Number(g.getAttribute('data-pct') || 0);
    const usd = Number(g.getAttribute('data-usd') || 0);
    const tok = Number(g.getAttribute('data-tok') || 0);
    const st = Number(g.getAttribute('data-steps') || 0);
    const memStr = g.getAttribute('data-mem') || '';
    tip.textContent = lbl + ' · ' + fmtPct(pct, usd) +
      (tok > 0 ? ' · ' + fmtTok(tok) : '') +
      ' · ' + st + (lang === 'zh' ? ' 轮 (' : ' steps (') + fmtUsd(usd) + ')' +
      (memStr ? ' · ' + memStr : '');
    tip.classList.add('show');
  };
  svg.onmouseleave = () => tip.classList.remove('show');
}

function describeIntegrityEvent(ev) {
  const kind = String(ev?.kind || '');
  const rawSummary = String(ev?.summary || '');
  const isZh = lang === 'zh';
  const catalog = {
    'bucket.rollback': {
      tagZh: '历史用量变小',
      tagEn: 'Usage dropped',
      titleZh: '历史用量变小（已保留原值）',
      titleEn: 'Past usage dropped (original kept)',
      fallbackZh: '某历史时段的本地用量记录比之前变小了，常见于删聊天记录或 IDE 撤回/压缩旧对话。系统已自动保留原数值，不会少算额度。',
      fallbackEn: 'Reported usage for a past hour dropped below a previously recorded total (deleting chats or IDE undo/compaction). Original total is preserved.',
    },
    'odometer.shrink': {
      tagZh: '本地对话减少',
      tagEn: 'Chat history shrank',
      titleZh: '本地历史对话记录减少',
      titleEn: 'Local chat history shrank',
      fallbackZh: '本机累计对话记录比之前变少了，常见于删除聊天会话、清理缓存或 IDE 撤回步骤。已上报统计不受影响。',
      fallbackEn: 'Local conversation files or step totals shrank compared to prior sync. Server totals remain intact.',
    },
    'device.limit': {
      tagZh: '设备数超限',
      tagEn: 'Device limit',
      titleZh: '新设备超出上限（已拦截）',
      titleEn: 'New device blocked (limit reached)',
      fallbackZh: '该成员绑定的设备数已达上限，新设备同步已被拒绝。如属正常换机，请在后台重置邀请码。',
      fallbackEn: 'This member hit the per-member device cap and a new device was blocked. Rotate their invite if they switched machines.',
    },
    'quota.unattributed': {
      tagZh: '额度异常消耗',
      tagEn: 'Unattributed drop',
      titleZh: '共享额度骤降（未查到对应上报）',
      titleEn: 'Unattributed quota drop',
      fallbackZh: '共享订阅池剩余额度明显下降，但同期未收到任何成员的新增用量记录，可能有成员在未开同步或切错账号的设备上消耗了额度。',
      fallbackEn: 'Shared weekly quota dropped noticeably while no member uploaded new usage — someone may be using an unsynced or mismatched device.',
    },
    'ghost.online': {
      tagZh: '疑似未报',
      tagEn: 'Suspect gap',
      titleZh: '共享池掉额期间疑似未上报',
      titleEn: 'Suspected unattributed usage',
      fallbackZh: '该成员在共享额度下降期间处于在线 0 上报、切号暂停或未同步状态，请核实本机同步是否正常开启。',
      fallbackEn: 'Member had zero reported usage, mismatch pause, or was offline during a shared quota drop.',
    },
    'quota.outlier': {
      tagZh: '额度冲突',
      tagEn: 'Quota conflict',
      titleZh: '异常订阅额度上报（已拒绝）',
      titleEn: 'Conflicting quota snapshot rejected',
      fallbackZh: '该成员上报的共享池剩余额度与主号同期核验值严重冲突，系统已忽略该异常值。',
      fallbackEn: 'Member reported a shared quota remaining % far lower than the authoritative master/peer check; ignored.',
    },
    'payload.anomaly': {
      tagZh: '数据异常',
      tagEn: 'Payload anomaly',
      titleZh: '上报用量比例异常（疑似篡改）',
      titleEn: 'Implausible usage payload detected',
      fallbackZh: '该设备上报了多轮对话但 Token 数为 0 或极低，疑似本地修改或缩水上报数据。',
      fallbackEn: 'Device reported multiple turns with zero or implausibly low tokens per step.',
    },
    'version.downgrade': {
      tagZh: '版本回退',
      tagEn: 'Version downgrade',
      titleZh: '客户端版本异常回退',
      titleEn: 'Client version downgraded',
      fallbackZh: '该设备客户端版本比之前上报的版本更旧，可能是手动降级或使用了修改版客户端。',
      fallbackEn: 'Device reverted to an older client version than previously observed.',
    },
    'session.wipe': {
      tagZh: '单会话删改',
      tagEn: 'Session wiped',
      titleZh: '单个历史会话消失或步数骤减',
      titleEn: 'Individual conversation wiped or shrank',
      fallbackZh: '匿名会话里程表检测到近期活跃的历史对话被删除或步数大幅减少（即使总步数持平或增加也会被捕获）。已上报到服务端的历史统计不受影响。',
      fallbackEn: 'Per-conversation anonymous odometer detected a vanished or shrunken active conversation. Server totals remain intact.',
    },
    'version.blocked': {
      tagZh: '版本被拦截',
      tagEn: 'Version blocked',
      titleZh: '低于最低客户端版本门禁（已拒收）',
      titleEn: 'Blocked by minimum version gate',
      fallbackZh: '该设备使用的客户端版本低于家庭组管理员设定的最低版本要求，同步已被拒绝。',
      fallbackEn: 'Sync rejected because the client version is below the admin-configured minimum version gate.',
    },
    'rate.underreport': {
      tagZh: '换算率偏低',
      tagEn: 'Low solo rate',
      titleZh: '单人活跃掉额换算率显著低于同组基准',
      titleEn: 'Solo-window usage rate significantly below peers',
      fallbackZh: '系统仅统计「仅该成员有新增上报、其他成员在线且无新增」的干净单人窗口，其每掉 1% 对应上报的金额与 Token 均明显低于同组其他成员均值，疑似存在按比例缩水上报。',
      fallbackEn: 'Across clean solo-active quota drop windows (peers online & idle), this member reported far less USD and tokens per 1% pool drop than peers.',
    },
    'lock.bypassed': {
      tagZh: '绕过锁定',
      tagEn: 'Lock bypassed',
      titleZh: '被锁定成员绕过客户端拦截继续使用',
      titleEn: 'Locked member bypassed client block',
      fallbackZh: '该成员在锁定期间仍有新增消费上报，疑似手动禁用了本地 Hook 或通过未安装 Hook 的客户端继续消耗共享额度。',
      fallbackEn: 'Member reported fresh usage while locked; likely disabled local hooks or used an unhooked client.',
    },
  };
  const info = catalog[kind] || {
    tagZh: kind || '风险提示',
    tagEn: kind || 'Risk notice',
    titleZh: '风险异常提示',
    titleEn: 'Risk anomaly detected',
    fallbackZh: rawSummary,
    fallbackEn: rawSummary,
  };

  let summary = rawSummary;
  if (isZh) {
    // Rewrite legacy jargon rows ("高水位" / "桶" / "DB 数") into plain human Chinese directly
    const legacyRb = rawSummary.match(/^(.+?)\\s+上报数据低于服务端高水位[（(]如\\s+(.+?)\\s+\\$([\\d.]+)\\s*->\\s*\\$([\\d.]+)[，,]\\s*共\\s*(\\d+)\\s*桶[）)]/);
    const legacyOdo = rawSummary.match(/^(.+?)\\s+本机对话统计异常回退[（(]DB\\s*数\\s*(\\d+)\\s*->\\s*(\\d+)[，,]\\s*历史轮次\\s*(\\d+)\\s*->\\s*(\\d+)[）)]/);
    const legacyDev = rawSummary.match(/^(.+?)\\s+试图绑定超出上限的新设备[（(]已达\\s*(\\d+)\\s*台上限[）)]/);
    const legacyUnattr = rawSummary.match(/^共享(.+?)由\\s*([\\d.]+)%\\s*骤降至\\s*([\\d.]+)%[（(]-([\\d.]+)%[）)][，,]但同窗口无任何成员用量上报(.*)$/);

    if (legacyRb) {
      const [, who, mod, pUsd, nUsd, cntStr] = legacyRb;
      const cnt = Number(cntStr) || 1;
      const prevN = Number(pUsd) || 0;
      const nextN = Number(nUsd) || 0;
      const mild = cnt === 1 && prevN > 0 && (prevN - nextN) / prevN < 0.35;
      const cause = mild
        ? '可能原因：在 IDE 中撤回/压缩了旧对话，或删除了少量历史消息。'
        : '可能原因：删除了本地聊天记录或清理了对话数据库。';
      const cntNote = cnt > 1 ? '（共涉及 ' + cnt + ' 个时段）' : '';
      summary = who + ' 的 ' + mod + ' 历史用量记录变小了（$' + pUsd + ' -> $' + nUsd + '）' + cntNote + '。' + cause + '系统已自动保留原数值，不会少算已用额度。';
    } else if (legacyOdo) {
      const [, who, db1, db2, st1, st2] = legacyOdo;
      summary = Number(db1) > Number(db2)
        ? who + ' 本机保存的历史对话文件变少了（对话文件 ' + db1 + ' -> ' + db2 + ' 个，累计轮次 ' + st1 + ' -> ' + st2 + '）。可能原因：删除了聊天会话或清理了本地缓存。已上报到服务端的统计不受影响。'
        : who + ' 本机历史对话累计轮次变少了（对话文件仍为 ' + db2 + ' 个，累计轮次 ' + st1 + ' -> ' + st2 + '）。可能原因：在 IDE 中撤回/重写了对话步骤或触发了上下文压缩。已上报到服务端的统计不受影响。';
    } else if (legacyDev) {
      const [, who, maxD] = legacyDev;
      summary = who + ' 尝试绑定超出上限的新设备（每人最多 ' + maxD + ' 台），系统已拒绝同步。可能原因：邀请码外泄或频繁换机，如属正常换机请在后台重置邀请码。';
    } else if (legacyUnattr) {
      const [, poolLbl, pPct, nPct, dPct, tail] = legacyUnattr;
      summary = '共享' + poolLbl + '从 ' + pPct + '% 骤降至 ' + nPct + '%（减少了 ' + dPct + '%），但同期未收到任何成员的新增用量记录' + (tail || '') + '。可能原因：有成员在未开同步或切错账号的设备上使用了家庭组额度。';
    } else if (!summary) {
      summary = info.fallbackZh;
    }
  } else {
    summary = info.fallbackEn;
  }

  return {
    tag: isZh ? info.tagZh : info.tagEn,
    title: isZh ? info.titleZh : info.titleEn,
    summary,
    explain: '',
  };
}

async function loadMemberDetail(memberId, opts) {
  const silent = Boolean(opts && opts.silent);
  const box = document.getElementById('detail-cell-' + memberId);
  if (!box) return;
  const seq = ++detailReqSeq;
  if (!silent || !box.querySelector('.detail-grid')) {
    box.innerHTML =
      '<div class="detail-skel-wrap">' +
        '<div class="detail-skel-head"><span class="inline-spin"></span><span>' + (lang === 'zh' ? '加载成员明细中...' : 'Loading member details...') + '</span></div>' +
        '<div class="detail-grid">' +
          '<div class="detail-col"><div class="skel" style="width:92px;height:11px;margin-bottom:8px"></div><div class="skel" style="width:100%;height:12px;margin-bottom:6px"></div><div class="skel" style="width:86%;height:12px"></div></div>' +
          '<div class="detail-col"><div class="skel" style="width:108px;height:11px;margin-bottom:8px"></div><div class="skel" style="width:100%;height:34px"></div></div>' +
          '<div class="detail-col"><div class="skel" style="width:88px;height:11px;margin-bottom:8px"></div><div class="skel" style="width:100%;height:12px;margin-bottom:6px"></div><div class="skel" style="width:74%;height:12px"></div></div>' +
        '</div>' +
      '</div>';
  }
  const qs = buildBoardQueryParams(false);
  try {
    const res = await fetch('/api/board/member/' + encodeURIComponent(memberId) + '?' + qs.toString(), { headers: viewHeaders(), credentials: 'same-origin', redirect: 'error' });
    if (seq !== detailReqSeq) return;
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const d = await res.json();
    if (seq !== detailReqSeq) return;
    const caps = d.caps || {};
    const q = d.quota || {};
    const isPoolMode = q.quotaMode === 'pool';
    const isSubMode = q.quotaMode === 'subscription';
    const quotaPct = q.quotaPct ?? 100;
    const tb = d.tokensBreakdown || {};
    const curServerVer = d.serverVersion || boardServerVersion || adminServerVersion || '';

    const subPoolItem = (lbl, poolObj) => {
      if (!poolObj || !poolObj.available) return '';
      const st = poolObj.status || 'ok';
      if (st === 'pending') return '<div class="detail-win-head"><span>' + esc(lbl) + '</span><strong>' +
        (lang === 'zh' ? '个人份额待核对' : 'Personal share pending') + '</strong></div>';
      const usedPool = Number(poolObj.memberPoolPct) || 0;
      const relPct = Number(poolObj.quotaUsedPct) || 0;
      const barPct = Math.min(100, relPct);
      const cd = fmtResetCountdown(poolObj.resetInMs);
      const overDiff = Math.round(Math.max(0, usedPool - quotaPct) * 10) / 10;
      const multiple = quotaPct > 0 ? Math.round((usedPool / quotaPct) * 10) / 10 : 0;
      let subLeft = '';
      if (usedPool <= 0) {
        subLeft = lang === 'zh' ? '本轮暂未消耗' : 'No usage this cycle';
      } else if (st === 'over' && overDiff > 0) {
        subLeft = lang === 'zh'
          ? '超额 +' + overDiff + '%（' + (multiple >= 1.5 ? '达限额 ' + multiple + ' 倍' : '达个人限额 ' + relPct + '%') + '）'
          : 'Over +' + overDiff + '% (' + (multiple >= 1.5 ? multiple + '× limit' : relPct + '% of limit') + ')';
      } else {
        subLeft = lang === 'zh' ? '达个人限额 ' + relPct + '%' : relPct + '% of personal limit';
      }
      const resetTxt = cd ? (lang === 'zh' ? cd + ' 后重置' : 'resets in ' + cd) : '';
      const provHint = poolObj.provisional
        ? (lang === 'zh' ? ' · 含待同步设备' : ' · pending sync')
        : '';
      return '<div>' +
        '<div class="detail-win-head" style="margin-bottom:2px">' +
          '<span style="color:var(--body)">' + esc(lbl) + '</span>' +
          '<span class="mono"><strong class="meter-pct ' + esc(st) + '">' + (lang === 'zh' ? '估算 ' : 'Est. ') + usedPool + '%</strong> <span style="color:var(--muted)">/ ' + quotaPct + '%</span></span>' +
        '</div>' +
        '<div class="detail-win-sub mono"><span>' + esc(subLeft + provHint) + '</span>' + (resetTxt ? '<span>' + esc(resetTxt) + '</span>' : '') + '</div>' +
        '<div class="meter-track"><div class="meter-fill ' + esc(st) + '" style="width:' + barPct + '%"></div></div>' +
      '</div>';
    };

    const shareWinItem = (lbl, winObj, usedUsd) => {
      const w = winObj || {};
      const st = isSubMode ? 'ok' : (w.quotaStatus || 'ok');
      const barPct = Math.min(100, isSubMode ? (Number(w.sharePct) || 0) : (Number(w.quotaUsedPct) || 0));
      const rightTxt = isPoolMode
        ? '<strong style="color:var(--ink)">' + (w.poolUsedPct || 0) + '%</strong> <span style="color:var(--muted)">/ ' + quotaPct + '% · ' + fmtUsd(usedUsd) + '</span>'
        : isSubMode
          ? '<strong style="color:var(--ink)">' + fmtPct(w.sharePct || 0, usedUsd) + '</strong> <span style="color:var(--muted)">· ' + fmtUsd(usedUsd) + '</span>'
          : '<strong style="color:var(--ink)">' + fmtPct(w.sharePct || 0, usedUsd) + '</strong> <span style="color:var(--muted)">/ ' + quotaPct + '% · ' + fmtUsd(usedUsd) + '</span>';
      return '<div>' +
        '<div class="detail-win-head">' +
          '<span style="color:var(--body)">' + esc(lbl) + '</span>' +
          '<span class="mono">' + rightTxt + '</span>' +
        '</div>' +
        '<div class="meter-track"><div class="meter-fill ' + esc(st) + '" style="width:' + barPct + '%"></div></div>' +
      '</div>';
    };

    const kvTile = (lbl, mainVal, subVal) =>
      '<div class="detail-kv-tile">' +
        '<div class="detail-kv-lbl">' + esc(lbl) + '</div>' +
        '<div class="detail-kv-val mono" title="' + esc(mainVal + (subVal ? ' ' + subVal : '')) + '">' + esc(mainVal) + (subVal ? ' <span>' + esc(subVal) + '</span>' : '') + '</div>' +
      '</div>';
    const fourthTile = (tb.thinkingTokens || 0) > 0
      ? kvTile(lang === 'zh' ? '思考占比' : 'Thinking', (tb.thinkingShareOfOutPct || 0) + '%', '(' + fmtTok(tb.thinkingTokens) + ')')
      : (tb.cacheSavedUsd || 0) > 0
        ? kvTile(lang === 'zh' ? '缓存省约' : 'Cache saved', fmtUsd(tb.cacheSavedUsd), '')
        : kvTile(lang === 'zh' ? '对话轮次' : 'Steps', String(d.periodSteps || 0), lang === 'zh' ? '轮' : 'steps');
    const cacheGrid =
      '<div class="detail-kv-grid">' +
        kvTile(lang === 'zh' ? '新输入' : 'Input', fmtTok(tb.inputTokens || 0), '(' + fmtUsd(tb.inputUsd || 0) + ')') +
        kvTile(lang === 'zh' ? '输出' : 'Output', fmtTok(tb.outputTokens || 0), '(' + fmtUsd(tb.outputUsd || 0) + ')') +
        kvTile(lang === 'zh' ? '缓存读取' : 'Cache read', fmtTok(tb.cacheReadTokens || 0), '(' + fmtUsd(tb.cacheReadUsd || 0) + ')') +
        fourthTile +
      '</div>';
    const card1Meta = (tb.totalTokens || 0) > 0
      ? '<span class="detail-col-meta mono" style="color:var(--good)">' + (lang === 'zh' ? '缓存命中 ' : 'Cache ') + (tb.cacheHitPct || 0) + '%</span>'
      : '';

    const mColor = (lastBoardMembers[memberId] && lastBoardMembers[memberId].color) || 'var(--primary)';
    const d7List = Array.isArray(d.daily7d) ? d.daily7d : [];
    const maxD = Math.max(0.01, ...d7List.map((x) => Number(x.usd) || 0));
    const total7dUsd = d7List.reduce((acc, x) => acc + (Number(x.usd) || 0), 0);
    const total7dSteps = d7List.reduce((acc, x) => acc + (Number(x.steps) || 0), 0);
    const active7dDays = d7List.filter((x) => (Number(x.usd) || 0) > 0 || (Number(x.steps) || 0) > 0).length;
    const avg7dUsd = d7List.length > 0 ? total7dUsd / d7List.length : 0;
    const activeAvgUsd = active7dDays > 0 ? total7dUsd / active7dDays : 0;
    let peakDay = null;
    for (const x of d7List) {
      if ((Number(x.usd) || 0) > 0 && (!peakDay || Number(x.usd) > Number(peakDay.usd))) {
        peakDay = x;
      }
    }
    const fmtCompactUsd = (val) => {
      const n = Number(val) || 0;
      if (n <= 0) return '';
      if (n >= 10) return '$' + Math.round(n);
      if (n >= 0.1) return '$' + n.toFixed(1);
      return '$' + n.toFixed(2);
    };
    const subObjForD7 = isSubMode && q.subscription ? q.subscription : null;
    const subLimPool = subObjForD7
      ? (subObjForD7.limitingPool === 'thirdParty' ? subObjForD7.thirdParty : subObjForD7.gemini)
      : null;
    const subCycleStartMs = Number(
      subLimPool?.cycleStartMs || subObjForD7?.gemini?.cycleStartMs || subObjForD7?.thirdParty?.cycleStartMs || 0,
    ) || null;
    const todayIdx = d7List.length - 1;
    let cycleStartIdx = -1;
    if (subCycleStartMs && d7List.length > 0) {
      for (let idx = 0; idx < d7List.length; idx++) {
        const ds = Number(d7List[idx].dayStartMs) || 0;
        if (ds > 0 && subCycleStartMs >= ds && subCycleStartMs < ds + 86_400_000) {
          cycleStartIdx = idx;
          break;
        }
      }
    }
    let defaultD7Idx = todayIdx >= 0 ? todayIdx : 0;
    if (todayIdx >= 0 && (Number(d7List[todayIdx]?.usd) || 0) <= 0) {
      for (let idx = todayIdx - 1; idx >= 0; idx--) {
        if ((Number(d7List[idx]?.usd) || 0) > 0) {
          defaultD7Idx = idx;
          break;
        }
      }
    }
    const savedPinned = pinnedD7ByMember[memberId];
    const activeD7Idx =
      Number.isInteger(savedPinned) && savedPinned >= 0 && savedPinned < d7List.length
        ? savedPinned
        : defaultD7Idx;

    const renderD7ReadoutHtml = (idx) => {
      const x = d7List[idx];
      if (!x) return '<span class="d7-readout-right">' + esc(lang === 'zh' ? '暂无 7 天数据' : 'No 7d data') + '</span>';
      const isTod = idx === todayIdx;
      const isCyc = idx === cycleStartIdx;
      const badges =
        (isTod ? '<span class="d7-readout-badge">' + (lang === 'zh' ? '今' : 'Today') + '</span>' : '') +
        (isCyc ? '<span class="d7-readout-badge is-cycle">' + (lang === 'zh' ? '本轮起' : 'Cycle') + '</span>' : '');
      const u = Number(x.usd) || 0;
      const st = Number(x.steps) || 0;
      const tk = Number(x.tokens) || 0;
      const left =
        '<span class="d7-readout-left mono">' +
          '<span>' + esc(x.label) + '</span>' +
          badges +
          (u > 0 ? '<span>' + fmtUsd(u) + '</span>' : '') +
        '</span>';
      const rightParts = [];
      if (u > 0 || st > 0) {
        rightParts.push(st + (lang === 'zh' ? ' 轮' : ' steps'));
        if (tk > 0) rightParts.push(fmtTok(tk));
        if (total7dUsd > 0) rightParts.push((lang === 'zh' ? '占 7 天 ' : '7d ') + fmtPct(x.sharePct || 0, u));
      } else {
        rightParts.push(lang === 'zh' ? '当日无消耗' : 'No usage');
      }
      return left + '<span class="d7-readout-right mono">' + esc(rightParts.join(' · ')) + '</span>';
    };

    const avgLinePct = avg7dUsd > 0 && maxD > 0 ? Math.max(4, Math.min(96, Math.round((avg7dUsd / maxD) * 100))) : 0;
    const avgLayerHtml = avgLinePct > 0
      ? '<div class="d7-avg-layer">' +
          '<div class="d7-avg-line" style="bottom:' + avgLinePct + '%"></div>' +
          '<span class="d7-avg-lbl mono" style="bottom:calc(' + avgLinePct + '% + 2px)">' + (lang === 'zh' ? '均 ' : 'avg ') + esc(fmtCompactUsd(avg7dUsd)) + '</span>' +
        '</div>'
      : '';

    const bars7d = d7List.map((x, idx) => {
      const u = Number(x.usd) || 0;
      const barH = u > 0 ? Math.max(7, Math.round((u / maxD) * 100)) : 0;
      const cls =
        'mini-col' +
        (idx === activeD7Idx ? ' is-active' : '') +
        (idx === cycleStartIdx && idx > 0 ? ' is-cycle-start' : '');
      const valTag = u > 0 ? '<span class="mini-val mono">' + esc(fmtCompactUsd(u)) + '</span>' : '';
      return '<div class="' + cls + '" data-d7-idx="' + idx + '" tabindex="0">' +
        '<div class="mini-bar" style="height:' + (u > 0 ? barH + '%' : '3px') + ';background:' + (u > 0 ? esc(mColor) : 'var(--surface-strong)') + '">' +
          valTag +
        '</div>' +
      '</div>';
    }).join('');

    const hasSubTags = todayIdx >= 0 || cycleStartIdx >= 0;
    const axis7d = d7List.map((x, idx) => {
      const isTod = idx === todayIdx;
      const isCyc = idx === cycleStartIdx;
      const cls =
        'd7-day' +
        (isTod ? ' is-today' : '') +
        (idx === activeD7Idx ? ' is-active' : '');
      let subTag = '';
      if (isTod && isCyc) {
        subTag = '<span class="d7-day-tag is-today">' + (lang === 'zh' ? '今·本轮' : 'Now') + '</span>';
      } else if (isTod) {
        subTag = '<span class="d7-day-tag is-today">' + (lang === 'zh' ? '今' : 'Now') + '</span>';
      } else if (isCyc) {
        subTag = '<span class="d7-day-tag">' + (lang === 'zh' ? '本轮' : 'Cycle') + '</span>';
      } else if (hasSubTags) {
        subTag = '<span class="d7-day-tag" style="visibility:hidden">·</span>';
      }
      return '<div class="' + cls + '" data-d7-idx="' + idx + '">' +
        '<span class="mini-lbl mono">' + esc(x.label.slice(3)) + '</span>' +
        subTag +
      '</div>';
    }).join('');

    const d7SummaryHtml =
      '<div class="d7-summary">' +
        '<div class="d7-stat">' +
          '<div class="d7-stat-lbl">' + (lang === 'zh' ? '7 天合计' : '7d total') + '</div>' +
          '<div class="d7-stat-val mono">' + fmtUsd(total7dUsd) + '</div>' +
          '<div class="d7-stat-sub mono">' + active7dDays + '/7 ' + (lang === 'zh' ? '天活跃' : 'active') + '</div>' +
        '</div>' +
        '<div class="d7-stat">' +
          '<div class="d7-stat-lbl">' + (lang === 'zh' ? '7 日日均' : 'Daily avg') + '</div>' +
          '<div class="d7-stat-val mono">' + fmtUsd(avg7dUsd) + '</div>' +
          '<div class="d7-stat-sub mono">' + (active7dDays > 0 && active7dDays < 7
            ? (lang === 'zh' ? '活跃均 ' : 'act ') + fmtCompactUsd(activeAvgUsd)
            : total7dSteps + (lang === 'zh' ? ' 轮' : ' steps')) + '</div>' +
        '</div>' +
        '<div class="d7-stat">' +
          '<div class="d7-stat-lbl">' + (lang === 'zh' ? '单日峰值' : 'Peak day') + '</div>' +
          '<div class="d7-stat-val mono">' + (peakDay ? fmtUsd(peakDay.usd) : '—') + '</div>' +
          '<div class="d7-stat-sub mono">' + (peakDay ? esc(peakDay.label) : (lang === 'zh' ? '暂无消耗' : 'No usage')) + '</div>' +
        '</div>' +
      '</div>';

    const devRows = (d.devices || []).length
      ? '<div class="dev-list">' + d.devices.map((dev) => {
          const shortId = dev.deviceTag || ('#' + String(dev.deviceId || '').replace(/^#/, '').slice(-4));
          const plat = dev.platform || '';
          const devKind = dev.clientKind || d.lastClientKind || '';
          const devVer = dev.clientVersion || d.lastClientVersion || '';
          const devVerBadge = renderClientVersionTag(devKind, devVer, curServerVer);
          const geoTxt = dev.country ? (dev.city ? dev.country + ' · ' + dev.city : dev.country) : '';
          const netTxt = dev.maskedIp
            ? dev.maskedIp + (geoTxt ? ' (' + geoTxt + ')' : '')
            : (geoTxt || (lang === 'zh' ? '本地网络' : 'Local network'));
          const usageTxt = (dev.tokens || 0) > 0
            ? fmtPct(dev.sharePct || 0, dev.totalUsd) + ' · ' + fmtTok(dev.tokens || 0)
            : (lang === 'zh' ? '本窗口无消耗' : 'No usage');
          return '<div class="dev-item">' +
            '<div class="dev-top">' +
              '<div class="dev-id-grp mono"><span class="dev-id-tag">' + esc(shortId) + '</span>' + (plat ? '<span>' + esc(plat) + '</span>' : '') + devVerBadge + '</div>' +
              '<span class="dev-time mono">' + esc((lang === 'zh' ? '最近联络 ' : 'Last seen ') + fmtAgo(dev.lastUpdatedAt)) + '</span>' +
            '</div>' +
            '<div class="dev-bot">' +
              '<span class="dev-net mono" title="' + esc(netTxt) + '">' + esc(netTxt) + '</span>' +
              '<span class="dev-usage mono">' + esc(usageTxt) + '</span>' +
            '</div>' +
            '<div class="dev-sync-line mono">' + esc(dev.usageThroughAt
              ? (lang === 'zh' ? '用量已同步至 ' : 'Synced through ') + new Date(dev.usageThroughAt).toLocaleString()
              : (lang === 'zh' ? '用量同步进度未知' : 'Usage coverage unknown')) + '</div>' +
          '</div>';
        }).join('') + '</div>'
      : d.versionReports?.length ? '' : '<div class="detail-foot-meta">' + esc(lang === 'zh' ? '暂无已上报设备' : 'No devices reported') + '</div>';

    const srcHeadParts = sourceParts(d.sources);
    const card2Meta = srcHeadParts.length
      ? '<span class="detail-col-meta mono">' + esc(srcHeadParts.join(' · ')) + '</span>'
      : '';

    const estTip = lang === 'zh' ? '未知新模型枚举，按保守参考单价估算' : 'Fallback model pricing';
    const modList = d.modelBreakdown || [];
    const modRows = modList.length
      ? '<div class="detail-model-list">' + modList.slice(0, 4).map((m, i) => {
          const rTip = m.rate ? (lang === 'zh' ? '单价 (每 1M In/Out/Cache)：' : 'Rate/1M: ') + fmtRateShort(m.rate) : '';
          const c = CURSOR_TIMELINE_COLORS[i % CURSOR_TIMELINE_COLORS.length];
          const w = Math.max(3, Math.min(100, Number(m.sharePct) || 0));
          return '<div class="detail-model-item" title="' + esc(rTip) + '">' +
            '<div class="detail-model-head">' +
              '<span class="model-name"><span class="dot" style="width:6px;height:6px;background:' + c + '"></span><span class="model-name-text">' + esc(m.model) + (m.isEstimated ? ' <span class="ntag ntag-gray" title="' + esc(estTip) + '">est</span>' : '') + '</span></span>' +
              '<span class="mono" style="white-space:nowrap;flex-shrink:0"><strong style="color:var(--ink)">' + fmtPct(m.sharePct, m.usd) + '</strong> <span style="color:var(--muted)">(' + fmtUsd(m.usd) + ')</span></span>' +
            '</div>' +
            '<div class="detail-model-track"><div class="detail-model-fill" style="width:' + w + '%;background:' + c + '"></div></div>' +
          '</div>';
        }).join('') + '</div>'
      : '<div style="font-size:11px;color:var(--muted)">' + (lang === 'zh' ? '当前窗口暂无模型用量' : 'No model usage in this window') + '</div>';
    const card3MetaParts = [];
    if (modList.length) card3MetaParts.push(modList.length + (lang === 'zh' ? ' 模型' : ' models'));
    card3MetaParts.push(Math.max(d.deviceCount || 0, d.versionReports?.length || 0) + (lang === 'zh' ? ' 台设备' : ' dev'));
    const card3Meta = '<span class="detail-col-meta mono">' + esc(card3MetaParts.join(' · ')) + '</span>';

    const auditEv = (d.recentIntegrityEvents || [])[0] || null;
    const shieldSvg = '<svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M8 1.8L13.2 4V7.8C13.2 11 10.9 13.4 8 14.3C5.1 13.4 2.8 11 2.8 7.8V4L8 1.8Z" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="M8 5.4V8.5M8 10.8H8.01" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>';
    const auditDesc = auditEv ? describeIntegrityEvent(auditEv) : null;
    const card3Bottom = auditEv && auditDesc
      ? '<div class="detail-audit-box' + (auditEv.severity === 'high' ? '' : ' is-warn') + '">' +
          '<div class="detail-audit-head"><span>' + shieldSvg + esc(auditDesc.title) + '</span><span class="detail-audit-time mono">' + esc(fmtAgo(auditEv.detected_at)) + '</span></div>' +
          '<div class="detail-audit-body">' + esc(auditDesc.summary) + '</div>' +
          (auditDesc.explain ? '<div class="detail-audit-explain">' + esc(auditDesc.explain) + '</div>' : '') +
        '</div>'
      : '<div class="detail-foot-meta mono"><span>' + esc(lang === 'zh' ? '本窗口累计' : 'Window total') + '</span><span>' + (d.periodSteps || 0) + (lang === 'zh' ? ' 轮 · ' : ' steps · ') + fmtTok(d.periodTokens || 0) + '</span></div>';

    const detailWinHtml = isSubMode && q.subscription
      ? subPoolItem(lang === 'zh' ? '本轮 Gemini 周限额' : 'Gemini weekly limit', q.subscription.gemini) +
        subPoolItem(lang === 'zh' ? '本轮 Claude 周限额' : 'Claude weekly limit', q.subscription.thirdParty) +
        shareWinItem(lang === 'zh' ? '今日历史用量占比' : 'Today usage', q.today, caps.dailyUsedUsd) +
        shareWinItem(lang === 'zh' ? '近 7 天历史用量占比' : '7d usage', q.weekly, caps.weeklyUsedUsd)
      : shareWinItem(lang === 'zh' ? '今日' : 'Daily', q.today, caps.dailyUsedUsd) +
        shareWinItem(lang === 'zh' ? '近 7 天' : '7 days', q.weekly, caps.weeklyUsedUsd) +
        shareWinItem(lang === 'zh' ? '本周期' : 'Cycle', q.cycle, caps.cycleUsedUsd);

    box.innerHTML =
      '<div class="detail-grid' + (silent ? '' : ' agf-reveal') + '">' +
        '<div class="detail-col">' +
          '<div class="detail-col-head"><h4>' + (isSubMode ? (lang === 'zh' ? '本轮限额与历史用量' : 'Quota limits & history') : (lang === 'zh' ? '多窗口占比与费用' : 'Window shares & cost')) + '</h4>' + card1Meta + '</div>' +
          '<div class="detail-win-list">' +
            detailWinHtml +
          '</div>' +
          cacheGrid +
        '</div>' +
        '<div class="detail-col">' +
          '<div class="detail-col-head"><h4>' + (lang === 'zh' ? '近 7 天走势' : '7-day trend') + '</h4>' + card2Meta + '</div>' +
          d7SummaryHtml +
          '<div class="d7-chart" data-d7-member="' + esc(memberId) + '">' +
            '<div class="d7-plot">' + avgLayerHtml + bars7d + '</div>' +
            '<div class="d7-axis">' + axis7d + '</div>' +
          '</div>' +
          '<div class="d7-readout" id="d7Readout_' + esc(memberId) + '">' + renderD7ReadoutHtml(activeD7Idx) + '</div>' +
        '</div>' +
        '<div class="detail-col">' +
          '<div class="detail-col-head"><h4>' + (lang === 'zh' ? '模型占比与设备' : 'Models & devices') + '</h4>' + card3Meta + '</div>' +
          modRows +
          renderVersionReports(d.versionReports, false) + devRows +
          card3Bottom +
        '</div>' +
      '</div>';

    const d7ChartEl = box.querySelector('.d7-chart');
    const d7ReadoutEl = box.querySelector('.d7-readout');
    if (d7ChartEl && d7ReadoutEl && d7List.length > 0) {
      let currentPinned = activeD7Idx;
      const setD7Highlight = (idx) => {
        if (!Number.isInteger(idx) || idx < 0 || idx >= d7List.length) return;
        d7ChartEl.querySelectorAll('[data-d7-idx]').forEach((el) => {
          el.classList.toggle('is-active', Number(el.getAttribute('data-d7-idx')) === idx);
        });
        d7ReadoutEl.innerHTML = renderD7ReadoutHtml(idx);
      };
      d7ChartEl.querySelectorAll('[data-d7-idx]').forEach((el) => {
        const idx = Number(el.getAttribute('data-d7-idx'));
        el.addEventListener('mouseenter', () => {
          d7ChartEl.classList.add('is-hovering');
          setD7Highlight(idx);
        });
        el.addEventListener('focus', () => {
          d7ChartEl.classList.add('is-hovering');
          setD7Highlight(idx);
        });
        el.addEventListener('click', (ev) => {
          ev.stopPropagation();
          currentPinned = idx;
          pinnedD7ByMember[memberId] = idx;
          setD7Highlight(idx);
        });
      });
      d7ChartEl.addEventListener('mouseleave', () => {
        d7ChartEl.classList.remove('is-hovering');
        setD7Highlight(currentPinned);
      });
    }

    focusedMemberDetail = d;
    if (lastBoardData) {
      renderActivityChart(lastBoardData);
      renderModelBreakdown(lastBoardData);
    }
  } catch (e) {
    box.innerHTML = '<div style="font-size:12px;color:var(--danger)">' + esc(e.message) + '</div>';
  }
}

function getSortedMembers(members) {
  const arr = (members || []).slice();
  const dir = sortDir === 'asc' ? 1 : -1;
  arr.sort((a, b) => {
    let va = 0;
    let vb = 0;
    if (sortKey === 'cap') {
      va = Number(a.quotaUsedPct) || 0;
      vb = Number(b.quotaUsedPct) || 0;
    } else if (sortKey === 'tokens') {
      va = Number(a.usedTokens) || 0;
      vb = Number(b.usedTokens) || 0;
    } else if (sortKey === 'active') {
      va = Number(a.lastSeenAt) || 0;
      vb = Number(b.lastSeenAt) || 0;
    } else {
      va = Number(a.usedUsd) || 0;
      vb = Number(b.usedUsd) || 0;
    }
    if (va !== vb) return (va - vb) * dir;
    return String(a.name || '').localeCompare(String(b.name || ''));
  });
  return arr;
}

function syncSortHeaders() {
  document.querySelectorAll('#memberTableHead th.sortable').forEach((th) => {
    const k = th.getAttribute('data-sort');
    const isAct = k === sortKey;
    th.classList.toggle('active-sort', isAct);
    const ind = th.querySelector('.sort-ind');
    if (ind) ind.textContent = isAct ? (sortDir === 'asc' ? '↑' : '↓') : '';
  });
}

function renderMemberRows(d) {
  syncSortHeaders();
  const tbody = document.getElementById('memberRows');
  const ribbonStrip = document.getElementById('ribbonStrip');
  const hasPlanSplit = Number(d.rules?.monthlyPlanCost || 0) > 0;
  const planCur = d.rules?.monthlyPlanCurrency || 'USD';
  const estTip = lang === 'zh' ? '未知新模型枚举，按保守参考单价估算' : 'Fallback model pricing';

  if (!d.members || d.members.length === 0) {
    if (ribbonStrip) ribbonStrip.style.display = 'none';
    tbody.innerHTML =
      '<tr><td colspan="5" style="border-bottom:none;padding:0">' +
      '<div class="empty-pane">' +
        '<h3>' + esc(lang === 'zh' ? '3 步开启你的 Google 家庭组透明看板' : 'Set up your Google Family Group board in 3 steps') + '</h3>' +
        '<ol class="empty-steps">' +
          '<li>1. ' + esc(lang === 'zh' ? '点击右上角或下方「家庭组管理」，输入管理员密钥解锁控制台' : 'Click Manage family and unlock with AGY_FAMILY_ADMIN_KEY') + '</li>' +
          '<li>2. ' + esc(lang === 'zh' ? '添加家庭成员（最多 6 人：1 位管理员 + 5 位成员，配额比例留空自动均分）' : 'Add up to 6 members (leave quota blank for automatic equal split)') + '</li>' +
          '<li>3. ' + esc(lang === 'zh' ? '复制一行接入命令发给成员，粘贴执行后 IDE 与 CLI 自动同步并启用 /family' : 'Send each member their 1-line command to sync IDE & CLI automatically') + '</li>' +
        '</ol>' +
        '<div class="empty-code mono">npm i -g agy-family &amp;&amp; agy-family join "agyfam://join?d=..."</div>' +
        '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
          '<button class="btn btn-primary" id="emptyOpenAdminBtn">' + esc(lang === 'zh' ? '打开家庭组管理，添加成员' : 'Open Family Manager') + '</button>' +
          '<button class="btn" id="emptyOpenGuideBtn">' + esc(t('guideBtn')) + '</button>' +
        '</div>' +
      '</div></td></tr>';
    document.getElementById('emptyOpenAdminBtn')?.addEventListener('click', () => document.getElementById('adminBtn').click());
    document.getElementById('emptyOpenGuideBtn')?.addEventListener('click', () => document.getElementById('guideBtn').click());
    return;
  }

  if (ribbonStrip) ribbonStrip.style.display = 'block';
  const triSvg = '<svg width="8" height="8" viewBox="0 0 10 10" fill="currentColor"><path d="M3 1.8L7.8 5L3 8.2V1.8Z"/></svg>';
  const sorted = getSortedMembers(d.members);
  const isPoolMode = d.summary?.quotaMode === 'pool';
  const isSubMode = d.summary?.quotaMode === 'subscription';
  const isLowSample = Boolean(d.summary?.isLowSampleRelative);
  const memberCount = Number(d.summary?.memberCount) || sorted.length || 1;
  const prevExpandedHtml = expandedMemberId
    ? (document.getElementById('detail-cell-' + expandedMemberId)?.innerHTML || '')
    : '';

  tbody.innerHTML = sorted.map((m) => {
    const rawQStatus = m.quotaStatus || 'ok';
    const qStatus = isLowSample && !isPoolMode && !isSubMode ? 'ok' : rawQStatus;
    const qPct = m.quotaPct ?? 100;
    const qUsed = Number(m.quotaUsedPct) || 0;
    const pUsed = Number(m.poolUsedPct) || 0;
    const overDiff = Math.round(Math.max(0, pUsed - qPct) * 10) / 10;
    const overMultiple = qPct > 0 ? Math.round((pUsed / qPct) * 10) / 10 : 0;
    const barW = memberCount <= 1 && !isPoolMode && !isSubMode
      ? (m.usedUsd > 0 ? 100 : 0)
      : (isPoolMode || isSubMode)
        ? Math.min(100, qUsed)
        : Math.min(100, m.usedUsd > 0 ? m.sharePct : 0);
    const isExpanded = expandedMemberId === m.id;
    const isMe = Boolean(myMemberId && m.id === myMemberId);
    const roleTag = m.role === 'manager' ? '<span class="ntag ntag-gray">' + esc(t('roleManagerShort')) + '</span>' : '';
    const meTag = isMe ? '<span class="ntag ntag-me">' + (lang === 'zh' ? '我' : 'You') + '</span>' : '';
    const overTagLabel =
      (isSubMode || isPoolMode) && overMultiple >= 1.5
        ? (lang === 'zh' ? '超出 ' + overMultiple + '×' : 'Over ' + overMultiple + '×')
        : t('over');
    const overTagTip =
      (isSubMode || isPoolMode) && overDiff > 0
        ? (lang === 'zh'
            ? '已消耗总池 ' + pUsed + '%，超出个人限额 ' + qPct + '%（+' + overDiff + '%）'
            : 'Used ' + pUsed + '% of pool vs ' + qPct + '% limit (+' + overDiff + '%)')
        : '';
    const statusTag = qStatus === 'over'
      ? '<span class="ntag ntag-over"' + (overTagTip ? ' title="' + esc(overTagTip) + '"' : '') + '>' + esc(overTagLabel) + '</span>'
      : qStatus === 'warn'
        ? '<span class="ntag ntag-warn">' + esc(t('warn')) + '</span>'
        : '';
    const integrityTag = m.integrityFlags7d > 0
      ? '<span class="ntag ntag-over" title="' + esc(lang === 'zh' ? '近 7 天检测到 ' + m.integrityFlags7d + ' 条异常风险记录，点击该行展开查看具体说明' : m.integrityFlags7d + ' risk event(s) detected in the past 7 days — click row for details') + '">' + (lang === 'zh' ? '风险 ' : 'Risk ') + m.integrityFlags7d + '</span>'
      : '';
    const lockInfo = m.lock || null;
    const lockTag = lockInfo?.locked
      ? '<span class="ntag ntag-over" title="' + esc(
          (lockInfo.source === 'manual'
            ? (lang === 'zh' ? '管理员手动锁定' : 'Manually locked by manager')
            : (lang === 'zh' ? '超额自动锁定（重置后自动恢复）' : 'Auto-locked due to quota limit')) +
          (lockInfo.reason ? ' · ' + lockInfo.reason : '')
        ) + '">' + esc(lockInfo.source === 'manual' ? t('lockedTag') : t('autoLockedTag')) + '</span>'
      : '';
    // Only surface non-normal account states as loud pills on Row 1; verified accounts show a clean green check beside email on Row 2.
    const acctAlertTag = m.accountStatus === 'mismatch'
      ? '<span class="ntag ntag-warn" title="' + esc(lang === 'zh' ? '当前已切换到其他 Google 账号，期间用量自动免计' : 'Switched to a non-family Google account; usage excluded') + '">' + esc(t('acctMismatch')) + '</span>'
      : m.accountStatus === 'unknown'
        ? '<span class="ntag ntag-gray" title="' + esc(lang === 'zh' ? '已绑定邮箱指纹，等待客户端下次同步核验' : 'Email bound; awaiting next client sync') + '">' + esc(t('acctPending')) + '</span>'
        : '';

    const quotaSuffix = m.isAutoQuota ? '' : (lang === 'zh' ? ' (指定)' : ' (pin)');
    let meterLeft = '';
    let meterRight = '';
    let meterTip = '';
    if (qStatus === 'pending') {
      meterLeft = '<span class="meter-pct">' + (lang === 'zh' ? '个人份额待核对' : 'Personal share pending') + '</span>';
      meterRight = '<span class="meter-cap mono">' + (lang === 'zh' ? '分配 ' : 'Limit ') + qPct + '%</span>';
    } else if (isSubMode) {
      meterLeft = '<span class="meter-pct mono ' + esc(qStatus) + '">' + (lang === 'zh' ? '估算 ' : 'Est. ') + pUsed + '%</span>';
      meterRight = '<span class="meter-cap mono">' + (lang === 'zh' ? '限额 ' : 'Limit ') + qPct + '%' + esc(quotaSuffix) + '</span>';
      const su = m.subscriptionUsage || null;
      const tipLines = [];
      if (su?.gemini?.available) {
        const gPool = Number(su.gemini.memberPoolPct) || 0;
        const gOver = Math.round(Math.max(0, gPool - qPct) * 10) / 10;
        const gMult = qPct > 0 ? Math.round((gPool / qPct) * 10) / 10 : 0;
        tipLines.push(
          (lang === 'zh' ? 'Gemini 周池：已用总池 ' : 'Gemini wk: ') +
            gPool + '% / ' + qPct + '%' +
            (gOver > 0
              ? (lang === 'zh' ? '（超额 +' + gOver + '%，' + (gMult >= 1.5 ? gMult + ' 倍' : (su.gemini.quotaUsedPct || 0) + '%') + '）' : ' (over +' + gOver + '%)')
              : ' (' + (lang === 'zh' ? '达个人限额 ' : '') + (su.gemini.quotaUsedPct || 0) + '%)'),
        );
      }
      if (su?.thirdParty?.available) {
        const tpPool = Number(su.thirdParty.memberPoolPct) || 0;
        const tpOver = Math.round(Math.max(0, tpPool - qPct) * 10) / 10;
        const tpMult = qPct > 0 ? Math.round((tpPool / qPct) * 10) / 10 : 0;
        tipLines.push(
          (lang === 'zh' ? 'Claude 周池：已用总池 ' : 'Claude wk: ') +
            tpPool + '% / ' + qPct + '%' +
            (tpOver > 0
              ? (lang === 'zh' ? '（超额 +' + tpOver + '%，' + (tpMult >= 1.5 ? tpMult + ' 倍' : (su.thirdParty.quotaUsedPct || 0) + '%') + '）' : ' (over +' + tpOver + '%)')
              : ' (' + (lang === 'zh' ? '达个人限额 ' : '') + (su.thirdParty.quotaUsedPct || 0) + '%)'),
        );
      }
      if (m.quotaProvisional) {
        tipLines.push(lang === 'zh' ? '部分成员设备尚未同步至最新观测，当前按已上报用量估算' : 'Estimated from currently reported usage; awaiting remaining device syncs');
      }
      tipLines.push(lang === 'zh' ? '主号周额度重置后限额自动归零，历史用量保留' : 'Limits auto-reset with weekly quota; usage history is kept');
      meterTip = tipLines.join(' · ');
    } else if (isPoolMode) {
      meterLeft = '<span class="meter-pct mono ' + esc(qStatus) + '">' + (lang === 'zh' ? '已用 ' : 'Used ') + pUsed + '%</span>';
      meterRight = '<span class="meter-cap mono">' + (lang === 'zh' ? '限额 ' : 'Limit ') + qPct + '%' + esc(quotaSuffix) + '</span>';
      meterTip = overDiff > 0
        ? (lang === 'zh' ? '已消耗总池 ' + pUsed + '% / 限额 ' + qPct + '%（超额 +' + overDiff + '%）' : 'Used ' + pUsed + '% of pool / ' + qPct + '% limit (+' + overDiff + '%)')
        : (lang === 'zh' ? '已消耗总池 ' + pUsed + '% / 限额 ' + qPct + '%（达个人限额 ' + qUsed + '%）' : 'Used ' + pUsed + '% of pool / ' + qPct + '% limit (' + qUsed + '%)');
    } else if (memberCount <= 1) {
      meterLeft = '<span class="meter-pct mono" style="color:var(--good)">' + (lang === 'zh' ? '份额 100%' : '100%') + '</span>';
      meterRight = '<span class="meter-cap">' + (lang === 'zh' ? '单成员独享' : 'Solo') + '</span>';
    } else {
      meterLeft = '<span class="meter-pct mono ' + esc(qStatus) + '">' + (m.usedUsd > 0 ? (lang === 'zh' ? '占 ' : 'Share ') + fmtPct(m.sharePct, m.usedUsd) : '0%') + '</span>';
      meterRight = '<span class="meter-cap mono">' + (lang === 'zh' ? '目标 ' : 'Target ') + qPct + '%' + esc(quotaSuffix) + '</span>';
      if (m.usedUsd > 0) {
        meterTip = lang === 'zh'
          ? '占全组 ' + m.sharePct + '% / 目标份额 ' + qPct + '%（约为目标的 ' + qUsed + '%）'
          : m.sharePct + '% of group vs ' + qPct + '% target (' + qUsed + '% of target)';
      }
    }

    const topMod = m.topModels && m.topModels[0];
    const primaryModel = topMod
      ? esc(topMod.model) +
        (topMod.sharePct !== undefined && m.topModels.length > 1 ? ' <span class="mono" style="color:var(--muted);font-weight:400">' + topMod.sharePct + '%</span>' : '') +
        (topMod.isEstimated ? ' <span class="ntag ntag-gray" title="' + esc(estTip) + '">est</span>' : '')
      : '<span style="color:var(--muted)">—</span>';

    const clientParts = sourceParts(m.sources);
    const fallbackClient = m.lastClientKind === 'extension'
      ? (lang === 'zh' ? '桌面扩展' : 'Desktop IDE')
      : m.lastClientKind === 'cli' ? 'CLI' : '—';
    const clientSub = clientParts.length ? clientParts.join(' / ') : fallbackClient;

    const subParts = [];
    if (isSubMode && (m.poolUsedPct || 0) > 0) subParts.push((lang === 'zh' ? '占周池 ' : 'wk pool ') + (m.poolUsedPct || 0) + '%');
    else if (isPoolMode && m.usedUsd > 0) subParts.push((lang === 'zh' ? '总池 ' : 'pool ') + (m.poolUsedPct || 0) + '%');
    if (hasPlanSplit && m.usedUsd > 0) subParts.push((lang === 'zh' ? '分摊 ' : 'split ') + fmtMoney(m.estPlanSplit, planCur));
    subParts.push((lang === 'zh' ? '参考 ' : 'ref ') + fmtUsd(m.usedUsd));

    const verifiedCheckSvg = '<span class="acct-check-ico" aria-hidden="true"><svg width="11" height="11" viewBox="0 0 16 16" fill="none"><circle cx="8" cy="8" r="6.5" stroke="currentColor" stroke-width="1.5"/><path d="M5.2 8.2L7.1 10.1L11 6.1" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></span>';
    const verifiedTip = lang === 'zh' ? 'SHA-256 指纹已核验为家庭组绑定邮箱' : 'Verified Google Family email SHA-256';
    const emailRowItem = m.emailHint
      ? '<span class="member-email-item mono"' + (m.accountStatus === 'verified' ? ' title="' + esc(verifiedTip) + '"' : '') + '>' +
          (m.accountStatus === 'verified' ? verifiedCheckSvg : '') +
          '<span>' + esc(m.emailHint) + '</span>' +
        '</span>'
      : (m.accountStatus === 'verified'
          ? '<span class="member-email-item" style="color:var(--good)" title="' + esc(verifiedTip) + '">' + verifiedCheckSvg + '<span>' + esc(lang === 'zh' ? '家庭组号已核验' : 'Family acct verified') + '</span></span>'
          : '');
    const curServerVer = d.serverVersion || boardServerVersion || adminServerVersion || '';
    const clientVerTag = renderClientVersionTag(m.lastClientKind, m.lastClientVersion, curServerVer, { showUnknown: Boolean(m.lastSeenAt) });

    const fmtDevDate = (ms) => {
      if (!ms || !Number.isFinite(Number(ms))) return '';
      const dt = new Date(Number(ms));
      return (dt.getMonth() + 1) + '/' + dt.getDate() + ' ' + String(dt.getHours()).padStart(2, '0') + ':' + String(dt.getMinutes()).padStart(2, '0');
    };
    const recentDevs = Array.isArray(m.recentDevices) ? m.recentDevices : [];
    const devTipLines = [];
    if (m.lastDeviceTag) {
      const firstTxt = m.lastDeviceFirstSeenAt ? (lang === 'zh' ? ' · 首次出现 ' : ' · first seen ') + fmtDevDate(m.lastDeviceFirstSeenAt) : '';
      devTipLines.push((lang === 'zh' ? '当前设备 ' : 'Current device ') + m.lastDeviceTag + (m.lastPlatform ? ' (' + m.lastPlatform + ')' : '') + firstTxt);
    }
    if (recentDevs.length > 1) {
      const listTxt = recentDevs
        .map((rd) => rd.tag + (rd.platform ? ' ' + rd.platform : '') + (rd.lastSeenAt ? ' · ' + fmtAgo(rd.lastSeenAt) : ''))
        .join(' / ');
      devTipLines.push((lang === 'zh' ? '已登记 ' + (m.deviceCount || recentDevs.length) + ' 台：' : (m.deviceCount || recentDevs.length) + ' devices: ') + listTxt);
    } else if (m.deviceCount === 1 && m.lastDeviceTag) {
      devTipLines.push(lang === 'zh' ? '仅检测到 1 台已登记设备，换设备后会变更新的设备尾号并提示' : '1 registered device; switching machines updates the device tag');
    }
    const devRowTip = devTipLines.join(' | ');

    const devRowParts = [];
    if (m.lastDeviceTag) {
      devRowParts.push('<span class="dev-tag-chip mono" title="' + esc(devRowTip) + '">' + esc(m.lastDeviceTag) + '</span>');
    }
    if (m.lastPlatform) {
      devRowParts.push('<span class="member-dev-plat mono">' + esc(m.lastPlatform) + '</span>');
    }
    if (m.isNewDevice) {
      devRowParts.push(
        '<span class="ntag ntag-warn" title="' +
          esc(lang === 'zh' ? '24 小时内检测到新的同步设备（' + (m.lastDeviceTag || '') + '）' : 'New sync device seen within 24h (' + (m.lastDeviceTag || '') + ')') +
        '">' + (lang === 'zh' ? '新设备' : 'New dev') + '</span>',
      );
    }
    const geoParts = [];
    if (m.lastCountry) geoParts.push(m.lastCountry);
    if (m.lastCity) geoParts.push(m.lastCity);
    const geoLabel = geoParts.join(' · ');
    if (m.lastMaskedIp && m.lastMaskedIp !== 'local') {
      devRowParts.push('<span class="member-dev-net mono">' + esc(m.lastMaskedIp + (geoLabel ? ' (' + geoLabel + ')' : '')) + '</span>');
    } else if (geoLabel) {
      devRowParts.push('<span class="member-dev-net mono">' + esc(geoLabel) + '</span>');
    }
    if ((m.deviceCount || 0) >= 1) {
      const isMultiDev = (m.deviceCount || 0) >= 2;
      devRowParts.push(
        '<span class="dev-cnt-chip' + (isMultiDev ? ' is-multi' : '') + ' mono" title="' + esc(devRowTip) + '">' +
          esc(m.deviceCount + (lang === 'zh' ? ' 台' : ' dev')) +
        '</span>',
      );
    }
    const devRowHtml = devRowParts.length
      ? '<div class="member-dev-row">' + devRowParts.join('') + '</div>'
      : '';

    let rowHtml = '<tr class="member-row' + (isMe ? ' is-me' : '') + (isExpanded ? ' is-expanded' : '') + '" data-member-id="' + esc(m.id) + '">' +
      '<td><div class="member-cell">' +
        '<span class="toggle-tri' + (isExpanded ? ' open' : '') + '">' + triSvg + '</span>' +
        '<div class="member-info">' +
          '<div class="member-name-row"><span class="dot" style="background:' + esc(m.color) + '"></span><span class="member-name">' + esc(m.name) + '</span>' + roleTag + meTag + clientVerTag + lockTag + statusTag + acctAlertTag + integrityTag + '</div>' +
          '<div class="member-sub"><span class="meta-chunk"><span class="live-dot ' + (m.online ? 'on' : 'off') + '"></span><span>' + esc(m.online ? t('online') : t('offline')) + ' ' + esc(fmtAgo(m.lastSeenAt)) + '</span></span>' + emailRowItem + '</div>' +
          (m.updateDeviceCount ? '<span class="ntag ntag-warn">' + m.updateDeviceCount + (lang === 'zh' ? ' 台设备需要更新' : ' devices need updating') + '</span>' : '') +
          devRowHtml +
        '</div>' +
      '</div></td>' +
      '<td><div class="meter-box"' + (meterTip ? ' title="' + esc(meterTip) + '"' : '') + '>' +
        '<div class="meter-top">' + meterLeft + meterRight + '</div>' +
        (qStatus === 'pending' ? '' : '<div class="meter-track"><div class="meter-fill ' + esc(qStatus) + '" style="width:' + barW + '%"></div></div>') +
      '</div></td>' +
      '<td class="c"><div class="spend-cell mono">' + fmtPct(m.sharePct, m.usedUsd) + '</div><div class="sub-cell mono">' + subParts.map((p) => '<span class="nw">' + esc(p) + '</span>').join('') + '</div></td>' +
      '<td class="c"><div class="mono" style="font-weight:500">' + fmtTok(m.usedTokens) + '</div><div class="sub-cell mono"><span class="nw">' + m.steps + (lang === 'zh' ? ' 轮' : ' steps') + '</span>' + (m.cacheHitPct > 0 ? '<span class="nw">' + m.cacheHitPct + '% ' + (lang === 'zh' ? '缓存' : 'cache') + '</span>' : '') + '</div></td>' +
      '<td class="c"><div class="model-cell-main">' + primaryModel + '</div><div class="sub-cell mono">' + esc(clientSub) + '</div></td>' +
    '</tr>';
    if (isExpanded) {
      rowHtml += '<tr class="detail-row"><td colspan="5" id="detail-cell-' + esc(m.id) + '"></td></tr>';
    }
    return rowHtml;
  }).join('');
  if (expandedMemberId && prevExpandedHtml) {
    const newBox = document.getElementById('detail-cell-' + expandedMemberId);
    if (newBox) newBox.innerHTML = prevExpandedHtml;
  }
}

function renderBoard(d) {
  if (d.serverVersion) {
    boardServerVersion = d.serverVersion;
    syncDisplayedVersion(d.serverVersion);
  }
  const title = d.boardTitle || 'Antigravity 家庭组';
  document.getElementById('boardTitle').textContent = title;
  document.title = title;
  document.getElementById('updatedLine').textContent = new Date(d.generatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

  const s = d.summary || {};
  const tb = d.tokensBreakdown || {};
  const rec = d.creditsReconciliation || {};
  const cyc = d.cycleInfo || {};
  const isPoolMode = s.quotaMode === 'pool';
  const isSubMode = s.quotaMode === 'subscription';
  const maxSeats = d.rules.maxMembers || 6;
  const allPendingWindows = (s.quotaWindows || []).filter((w) => w.status === 'pending');
  const unattributedWindows = allPendingWindows.filter(
    (w) => w.reason === 'no-matching-usage' || (String(w.pool || '').endsWith('weekly') && !(Number(w.tokens) > 0) && !(Number(w.steps) > 0)),
  );
  const weeklyCoveragePending = allPendingWindows.find(
    (w) => String(w.pool || '').endsWith('weekly') && w.reason === 'coverage',
  ) || null;
  const coverageBanner = document.getElementById('coverageBanner');
  coverageBanner.className = unattributedWindows.length ? 'callout show amber-box' : 'callout';
  coverageBanner.textContent = unattributedWindows.length ? (lang === 'zh' ? '家庭额度待核对　' : 'Family quota pending reconciliation · ') +
    unattributedWindows.map((w) => formatPendingWindow(w, lang)).join(' / ') : '';

  if (d.rules && Number.isFinite(Number(d.rules.timezoneOffsetMin))) {
    boardTzOffsetMin = Number(d.rules.timezoneOffsetMin);
  }
  updateRangeTriggerLabel(d.window || null);

  // KPI 1: Hero Usage / Pool %
  const winFromShort = d.window?.fromDate ? fmtShortDate(d.window.fromDate) : '';
  const winToShort = d.window?.toDate ? fmtShortDate(d.window.toDate) : winFromShort;
  const customRangeTitle = winFromShort
    ? (winFromShort === winToShort ? winFromShort : winFromShort + ' – ' + winToShort)
    : (lang === 'zh' ? '自定义范围' : 'Custom range');
  const periodNames = isPoolMode
    ? {
        today: lang === 'zh' ? '今日共享总池已用' : 'Today pool used',
        yesterday: lang === 'zh' ? '昨日共享总池已用' : 'Yesterday pool used',
        '7d': lang === 'zh' ? '近 7 天共享总池已用' : '7d pool used',
        cycle: lang === 'zh' ? '本周期共享总池已用' : 'Cycle pool used',
        '30d': lang === 'zh' ? '近 30 天共享总池已用' : '30d pool used',
        custom: lang === 'zh' ? customRangeTitle + ' 共享总池已用' : customRangeTitle + ' pool used',
      }
    : {
        today: lang === 'zh' ? '今日家庭组总用量' : 'Today family usage',
        yesterday: lang === 'zh' ? '昨日家庭组总用量' : 'Yesterday family usage',
        '7d': lang === 'zh' ? '近 7 天家庭组总用量' : '7-day family usage',
        cycle: lang === 'zh' ? '本周期家庭组总用量' : 'Cycle family usage',
        '30d': lang === 'zh' ? '近 30 天家庭组总用量' : '30-day family usage',
        custom: lang === 'zh' ? customRangeTitle + ' 家庭组总用量' : customRangeTitle + ' usage',
      };
  document.getElementById('heroEyebrow').textContent = periodNames[d.period] || t('heroSpend');
  const mq = d.masterSubscriptionQuota || null;
  const pickNextReset = (aAt, aIn, bAt, bIn) => {
    const cands = [];
    if (aAt && Number(aIn) > 0) cands.push({ resetAt: Number(aAt), resetInMs: Number(aIn) });
    if (bAt && Number(bIn) > 0) cands.push({ resetAt: Number(bAt), resetInMs: Number(bIn) });
    cands.sort((x, y) => x.resetAt - y.resetAt);
    return cands[0] || null;
  };
  const gMq = mq?.gemini || {};
  const tpMq = mq?.thirdParty || {};
  const next5h = mq?.configured
    ? pickNextReset(gMq.fiveHourResetAt, gMq.fiveHourResetInMs, tpMq.fiveHourResetAt, tpMq.fiveHourResetInMs)
    : null;
  const nextWk = mq?.configured
    ? pickNextReset(gMq.weeklyResetAt, gMq.weeklyResetInMs, tpMq.weeklyResetAt, tpMq.weeklyResetInMs)
    : null;
  const has5hData = Boolean(mq?.configured && (gMq.fiveHourPct != null || tpMq.fiveHourPct != null));
  const hasWkData = Boolean(mq?.configured && (gMq.weeklyPct != null || tpMq.weeklyPct != null));
  const subResetCd = nextWk ? fmtResetCountdown(nextWk.resetInMs) : (isSubMode ? fmtResetCountdown(s.quotaResetInMs) : '');
  const heroResetEl = document.getElementById('heroPacingReset');
  if (heroResetEl) {
    if (mq?.configured && (has5hData || hasWkData)) {
      const parts = [];
      const tipParts = [];
      if (has5hData) {
        if (next5h) {
          const cd5 = fmtResetCountdown(next5h.resetInMs);
          const tm5 = fmtResetTimeShort(next5h.resetAt, false);
          parts.push('5h ' + cd5 + ' (' + tm5 + ')');
          tipParts.push((lang === 'zh' ? '5 小时重置：' : '5h reset: ') + new Date(next5h.resetAt).toLocaleString() + ' (' + cd5 + ')');
        } else {
          parts.push(lang === 'zh' ? '5h 满额' : '5h full');
          tipParts.push(lang === 'zh' ? '5 小时额度：满额待触发' : '5h quota: full / ready');
        }
      }
      if (hasWkData) {
        const wkLblShort = lang === 'zh' ? '周 ' : 'Wk ';
        if (nextWk) {
          const cdW = fmtResetCountdown(nextWk.resetInMs);
          const tmW = fmtResetTimeShort(nextWk.resetAt, true);
          parts.push(wkLblShort + cdW + ' (' + tmW + ')');
          tipParts.push((lang === 'zh' ? '周额度重置：' : 'Weekly reset: ') + new Date(nextWk.resetAt).toLocaleString() + ' (' + cdW + ')');
        } else {
          parts.push(lang === 'zh' ? '周 满额' : 'Wk full');
          tipParts.push(lang === 'zh' ? '周额度：满额待触发' : 'Weekly quota: full / ready');
        }
      }
      heroResetEl.textContent = parts.join(' · ');
      heroResetEl.title = tipParts.join('\\n');
    } else {
      heroResetEl.textContent = cyc.nextResetLabel
        ? (lang === 'zh' ? cyc.nextResetLabel + ' 重置 (' + cyc.daysRemaining + 'd)' : 'Resets ' + cyc.nextResetLabel)
        : '';
      heroResetEl.title = '';
    }
  }

  if (isPoolMode) {
    document.getElementById('heroTotalUsd').textContent = (s.poolUsedPct ?? 0) + '%';
    document.getElementById('heroCapContext').textContent = lang === 'zh'
      ? '总池 ' + Number(s.poolTotalCredits || 0).toLocaleString() + ' Credits · 折算参考 ' + fmtUsd(s.totalUsd)
      : Number(s.poolTotalCredits || 0).toLocaleString() + ' Credits · ref ' + fmtUsd(s.totalUsd);
  } else {
    document.getElementById('heroTotalUsd').textContent = fmtTok(s.totalTokens) + ' Tokens';
    const planExtra = Number(d.rules?.monthlyPlanCost || 0) > 0
      ? ' · ' + (lang === 'zh' ? '月费 ' : 'plan ') + fmtMoney(d.rules.monthlyPlanCost, d.rules.monthlyPlanCurrency)
      : '';
    document.getElementById('heroCapContext').textContent = lang === 'zh'
      ? (s.totalSteps || 0) + ' 轮 · 参考 ' + fmtUsd(s.totalUsd) + planExtra
      : (s.totalSteps || 0) + ' steps · ref ' + fmtUsd(s.totalUsd) + planExtra;
  }

  const deltaEl = document.getElementById('heroDeltaBadge');
  if (deltaEl) {
    const cmp = d.comparison || {};
    const dPct = cmp.deltaUsdPct;
    const cmpLblMap = lang === 'zh'
      ? { yesterday: '较昨日', prevDay: '较前日', prev7d: '较前7天', prev30d: '较前30天', prevCycle: '较上周期', prevRange: '较上期' }
      : { yesterday: 'vs yest', prevDay: 'vs prev', prev7d: 'vs prev 7d', prev30d: 'vs prev 30d', prevCycle: 'vs prev', prevRange: 'vs prev' };
    if (dPct !== null && dPct !== undefined && Number(cmp.prevTotalUsd || 0) >= 0.05 && Number(s.totalUsd || 0) > 0) {
      const sign = dPct > 0 ? '↑ +' : dPct < 0 ? '↓ ' : '';
      deltaEl.className = 'delta-badge mono' + (dPct > 5 ? ' up' : dPct < -5 ? ' down' : '');
      deltaEl.textContent = sign + Math.round(dPct) + '% ' + (cmpLblMap[cmp.labelKey] || '');
      deltaEl.style.display = 'inline-flex';
    } else {
      deltaEl.style.display = 'none';
    }
  }

  // KPI 2: Quota Balance & Online Seats
  const overCnt = Number(s.overQuotaCount) || 0;
  const warnCnt = Number(s.warnQuotaCount) || 0;
  const isLowSample = Boolean(s.isLowSampleRelative);
  let quotaCls = overCnt > 0 ? 'ntag-over' : warnCnt > 0 ? 'ntag-warn' : 'ntag-good';
  let quotaText = overCnt > 0
    ? (lang === 'zh' ? overCnt + ' 人超出份额' : overCnt + ' over share')
    : warnCnt > 0
      ? (lang === 'zh' ? warnCnt + ' 人略超份额' : warnCnt + ' above share')
      : (lang === 'zh' ? '份额均衡' : 'Balanced');
  if (isLowSample && !isPoolMode && !isSubMode && (overCnt > 0 || warnCnt > 0 || s.totalUsd === 0)) {
    quotaCls = s.totalUsd > 0 ? 'ntag-gray' : 'ntag-good';
    quotaText = s.totalUsd > 0
      ? (lang === 'zh' ? '早期样本 · 暂不预警' : 'Early sample')
      : (lang === 'zh' ? '当前窗口无消耗' : 'No usage yet');
  }
  const pendingQuotaCnt = Number(s.pendingQuotaCount) || 0;
  document.getElementById('kpiSeatsBadge').textContent =
    (lang === 'zh' ? '在线 ' : 'Online ') + (s.onlineCount || 0) + '/' + (s.memberCount || 0) + ' (' + maxSeats + ')';
  if (pendingQuotaCnt > 0 && pendingQuotaCnt >= (s.memberCount || 0) && !overCnt && !warnCnt) {
    quotaCls = 'ntag-warn';
    quotaText = lang === 'zh' ? '个人份额待核对' : 'Personal shares pending';
  }
  document.getElementById('kpiQuotaMain').innerHTML =
    '<span class="ntag ' + quotaCls + '" style="font-size:12.5px;padding:3px 10px">' + esc(quotaText) + '</span>';
  const hasCustomQuota = (d.members || []).some((m) => !m.isAutoQuota);
  const equalShareLbl = s.memberCount > 0 ? (Math.round((100 / s.memberCount) * 10) / 10) + '%' : '100%';
  const hasOffline = (s.memberCount || 0) > (s.onlineCount || 0);
  const covNote = weeklyCoveragePending
    ? (lang === 'zh'
        ? ' · ' + weeklyCoveragePending.coveredMembers + '/' + weeklyCoveragePending.memberCount + ' 已核对最新观测'
        : ' · ' + weeklyCoveragePending.coveredMembers + '/' + weeklyCoveragePending.memberCount + ' synced')
    : '';
  document.getElementById('kpiQuotaSub').textContent = isSubMode
    ? (hasCustomQuota
        ? (lang === 'zh' ? '按同模型池上报用量估算个人份额' : 'Estimates use reported usage in each pool')
        : (lang === 'zh' ? '按主号周额度自动均分 · ' + equalShareLbl + '/人' : 'Master weekly quota · ' + equalShareLbl + ' each')) +
      covNote +
      (hasOffline && !covNote ? (lang === 'zh' ? ' · 含离线成员' : ' · offline members') : '')
    : isLowSample && !isPoolMode && s.totalUsd > 0
      ? (lang === 'zh' ? '总额达 $5 且多人活跃后启用份额预警' : 'Alerts activate once spend ≥ $5')
      : hasCustomQuota
        ? (lang === 'zh' ? '按自定义配额比例核算' : 'Custom percentage split')
        : (lang === 'zh' ? '自动均分 · 每人 ' + equalShareLbl : 'Auto-equal · ' + equalShareLbl + ' each');

  // KPI 3: Cache Hit & Client Split %
  syncHostedFilterButtons(tb);
  document.getElementById('kpiCacheVal').textContent = tb.totalTokens > 0 ? (tb.cacheHitPct || 0) + '%' : '—';
  document.getElementById('kpiClientSplit').textContent = s.totalUsd > 0
    ? sourceParts(tb, 'SharePct').join(' · ')
    : '';
  document.getElementById('kpiCacheSub').textContent = tb.cacheSavedUsd > 0
    ? (lang === 'zh' ? '省约参考 ' : 'Saved ref ') + fmtUsd(tb.cacheSavedUsd) + ((tb.thinkingTokens || 0) > 0 ? (lang === 'zh' ? ' · 思考 ' : ' · Think ') + fmtTok(tb.thinkingTokens) : '')
    : (lang === 'zh' ? 'Input + Cache 复用效率' : 'Prompt cache efficiency');

  // KPI 4: Master Account Subscription Quota (5h / Weekly live remaining %)
  const k4Title = document.getElementById('kpiMasterTitle');
  const k4Meta = document.getElementById('kpiMasterMeta');
  const k4Body = document.getElementById('kpiMasterBody');
  const k4Sub = document.getElementById('kpiMasterSub');
  if (k4Title) k4Title.textContent = t('kpiMaster');
  if (mq && mq.configured) {
    const rawTier = (mq.planTier || '').trim();
    const shortTier = rawTier.startsWith('Google AI ') ? rawTier.slice(10).trim() : (rawTier || 'Plan');
    const syncAge = fmtAgo(mq.observedAt || mq.updatedAt);
    if (k4Meta) {
      k4Meta.style.color = mq.stale ? 'var(--warn)' : 'var(--muted)';
      k4Meta.innerHTML = '<span class="mq-tier-pill">' + esc(shortTier) + '</span> ' + esc(syncAge);
    }
    const renderSlot = (winLbl, pct, resetMs, resetAt) => {
      const hasVal = pct !== null && pct !== undefined;
      const cls = mqHealthCls(pct);
      const valStr = hasVal ? Math.round(Number(pct)) + '%' : '—';
      const cd = fmtResetCountdown(resetMs);
      const exactTm = resetAt && Number(resetMs) > 0 ? new Date(Number(resetAt)).toLocaleString() : '';
      const tip = cd
        ? (lang === 'zh' ? cd + ' 后重置' + (exactTm ? '（' + exactTm + '）' : '') : 'resets in ' + cd + (exactTm ? ' (' + exactTm + ')' : ''))
        : '';
      return '<div class="mq-slot" title="' + esc(tip) + '">' +
        '<div class="mq-slot-top"><span>' + esc(winLbl) + (cd ? ' ' + esc(cd) : '') + '</span><strong class="mono ' + cls + '">' + esc(valStr) + '</strong></div>' +
        '<div class="mq-track"><div class="mq-fill ' + cls + '" style="width:' + (hasVal ? Math.max(0, Math.min(100, Number(pct))) : 0) + '%"></div></div>' +
      '</div>';
    };
    const g = mq.gemini || {};
    const tp = mq.thirdParty || {};
    const wkLbl = lang === 'zh' ? '周' : 'wk';
    if (k4Body) {
      k4Body.innerHTML =
        '<div class="mq-bars">' +
          '<div class="mq-row"><span class="mq-fam">Gemini</span>' +
            renderSlot('5h', g.fiveHourPct, g.fiveHourResetInMs, g.fiveHourResetAt) +
            renderSlot(wkLbl, g.weeklyPct, g.weeklyResetInMs, g.weeklyResetAt) +
          '</div>' +
          '<div class="mq-row"><span class="mq-fam">Claude</span>' +
            renderSlot('5h', tp.fiveHourPct, tp.fiveHourResetInMs, tp.fiveHourResetAt) +
            renderSlot(wkLbl, tp.weeklyPct, tp.weeklyResetInMs, tp.weeklyResetAt) +
          '</div>' +
        '</div>';
    }
    if (k4Sub) {
      k4Sub.className = 'kpi-sub mono mq-sub';
      k4Sub.style.color = '';
      let syncLabel = '';
      if (mq.syncMode === 'collaborative' && mq.latestContributorName) {
        syncLabel = lang === 'zh'
          ? (mq.contributorCount > 1
              ? '成员 ' + mq.latestContributorName + ' 等 ' + mq.contributorCount + ' 人协同'
              : '成员 ' + mq.latestContributorName + ' 协同同步')
          : (mq.contributorCount > 1
              ? 'Synced by ' + mq.contributorCount + ' members'
              : 'Synced via ' + mq.latestContributorName);
      } else if (mq.syncMode === 'reconciled' && mq.contributorCount > 1) {
        syncLabel = lang === 'zh' ? mq.contributorCount + ' 人协同校准' : mq.contributorCount + '-way reconciled';
      } else if (!mq.stale && (!mq.syncMode || mq.syncMode === 'master')) {
        syncLabel = lang === 'zh' ? '主号实时同步' : 'Synced from master';
      }

      const rows = [];
      if (mq.accountLabel || syncLabel) {
        rows.push(
          '<div class="mq-sub-row">' +
            (mq.accountLabel ? '<span class="mq-sub-acct">' + esc(mq.accountLabel) + '</span>' : '') +
            (syncLabel ? '<span class="mq-sub-item">' + esc(syncLabel) + '</span>' : '') +
          '</div>',
        );
      }
      if (mq.stale) {
        rows.push(
          '<div class="mq-sub-row"><span class="mq-sub-item warn">' +
            esc(lang === 'zh' ? '缓存偏旧 · 待后台刷新' : 'Stale · awaiting auto-refresh') +
          '</span></div>',
        );
      } else if (next5h || nextWk) {
        const resetCls = mq.status === 'limited' ? ' danger' : (mq.status === 'low' ? ' warn' : '');
        rows.push(
          '<div class="mq-sub-row">' +
            (next5h ? '<span class="mq-sub-item' + resetCls + '">' + esc((lang === 'zh' ? '5h重置 ' : '5h reset ') + fmtResetTimeShort(next5h.resetAt, false)) + '</span>' : '') +
            (nextWk ? '<span class="mq-sub-item' + resetCls + '">' + esc((lang === 'zh' ? '周重置 ' : 'Wk reset ') + fmtResetTimeShort(nextWk.resetAt, true)) + '</span>' : '') +
          '</div>',
        );
      }
      k4Sub.innerHTML = rows.join('');
    }
  } else {
    if (k4Meta) {
      k4Meta.style.color = 'var(--primary)';
      k4Meta.textContent = t('bindMasterLink');
    }
    if (k4Body) {
      k4Body.innerHTML = '<div class="kpi-val-row"><div class="kpi-val" style="font-size:18px;color:var(--muted)">' + (lang === 'zh' ? '待任意成员同步' : 'Awaiting sync') + '</div></div>';
    }
    if (k4Sub) {
      k4Sub.className = 'kpi-sub mono';
      k4Sub.style.color = 'var(--muted)';
      k4Sub.textContent = lang === 'zh' ? '主号或任一已核验成员使用 agy 后自动捕获' : 'Auto-captured when master or any verified member uses agy';
    }
  }

  // Rules caption in Member Panel Header
  document.getElementById('rulesLine').textContent = isSubMode
    ? (lang === 'zh'
        ? '上限 ' + maxSeats + ' 人 · ' + (subResetCd ? '主号周额度 ' + subResetCd + ' 后自动重置' : '限额随主号周额度自动重置') + '（历史用量保留）· 点击成员展开'
        : 'Max ' + maxSeats + ' · ' + (subResetCd ? 'weekly quota resets in ' + subResetCd : 'auto-resets with master quota') + ' (history kept) · click row to expand')
    : (lang === 'zh'
        ? '上限 ' + maxSeats + ' 人 · 限额随主号周额度自动重置（历史用量保留）· 点击表头排序 / 点击成员展开'
        : 'Max ' + maxSeats + ' · limits reset with master quota (history kept) · click row to expand');

  // Master Low-Quota Callout Strip
  const banner = document.getElementById('reconcileBanner');
  const warnSvg = '<svg class="callout-icon" viewBox="0 0 16 16" fill="none"><path d="M8 2.2L14.2 13.2H1.8L8 2.2Z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="M8 6.4V9.5M8 11.4V11.6" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>';
  if (mq && mq.configured && (mq.status === 'limited' || mq.status === 'low')) {
    const isLim = mq.status === 'limited';
    banner.className = isLim ? 'callout show warn-box' : 'callout show amber-box';
    const g = mq.gemini || {};
    const tp = mq.thirdParty || {};
    const parts = [];
    if (g.weeklyPct !== null && g.weeklyPct !== undefined) {
      parts.push('Gemini ' + (lang === 'zh' ? '周 ' : 'wk ') + g.weeklyPct + '%' + (g.weeklyResetInMs ? ' (' + fmtResetCountdown(g.weeklyResetInMs) + ')' : '') + (g.fiveHourPct !== null ? ' · 5h ' + g.fiveHourPct + '%' : ''));
    }
    if (tp.weeklyPct !== null && tp.weeklyPct !== undefined && (tp.weeklyPct <= 20 || (tp.fiveHourPct !== null && tp.fiveHourPct <= 20))) {
      parts.push('Claude ' + (lang === 'zh' ? '周 ' : 'wk ') + tp.weeklyPct + '%' + (tp.fiveHourPct !== null ? ' · 5h ' + tp.fiveHourPct + '%' : ''));
    }
    banner.innerHTML = warnSvg +
      '<div><span class="callout-strong">' +
      (isLim
        ? (lang === 'zh' ? '主号订阅额度已达上限：' : 'Master subscription limit reached: ')
        : (lang === 'zh' ? '主号订阅额度偏低：' : 'Master subscription quota low: ')) +
      '</span>' + esc(parts.join(' | ')) + '</div>';
  } else {
    banner.className = 'callout';
    banner.innerHTML = '';
  }

  // Proportional Share Ribbon
  const ribbon = document.getElementById('shareRibbon');
  const legend = document.getElementById('shareLegend');
  const activeSpenders = (d.members || []).filter((m) => m.usedUsd > 0);
  if (!activeSpenders.length) {
    ribbon.innerHTML = '';
    const jumpBtns = d.period === 'today'
      ? ' <button type="button" class="empty-quick-btn" data-quick-period="yesterday">' + (lang === 'zh' ? '查看昨日' : 'Yesterday') + '</button>' +
        ' <button type="button" class="empty-quick-btn" data-quick-period="7d">' + (lang === 'zh' ? '查看近 7 天' : 'Last 7d') + '</button>'
      : ' <button type="button" class="empty-quick-btn" data-quick-period="30d">' + (lang === 'zh' ? '查看近 30 天' : 'Last 30d') + '</button>';
    legend.innerHTML = '<span style="color:var(--muted)">' + (lang === 'zh' ? '当前窗口暂无用量记录' : 'No usage recorded in this window yet') + '</span>' + jumpBtns;
  } else {
    ribbon.innerHTML = activeSpenders.map((m) =>
      '<div class="ribbon-seg" data-jump-member="' + esc(m.id) + '" style="width:' + Math.max(1.5, m.sharePct) + '%;background:' + esc(m.color) + '" title="' + esc(m.name) + ' · ' + esc(t('colUsd')) + ' ' + fmtPct(m.sharePct, m.usedUsd) + '"></div>'
    ).join('');
    legend.innerHTML = '<span title="' + esc(t('reportedShareHelp')) + '">' + esc(t('colUsd')) + '</span>' + activeSpenders.slice(0, 6).map((m) =>
      '<span class="legend-item"><span class="dot" style="background:' + esc(m.color) + '"></span><span>' + esc(m.name) + '</span><strong class="mono" style="color:var(--ink);font-weight:500">' + fmtPct(m.sharePct, m.usedUsd) + '</strong>' +
      '</span>'
    ).join('');
  }

  lastBoardMembers = {};
  (d.members || []).forEach((m) => { lastBoardMembers[m.id] = m; });
  renderMemberRows(d);
  renderActivityChart(d);
  renderModelBreakdown(d);
}

function renderModelBreakdown(d) {
  const focus = focusedMemberDetail && expandedMemberId === focusedMemberDetail.id ? focusedMemberDetail : null;
  const models = focus ? (focus.modelBreakdown || []) : (d.modelBreakdown || []);
  const tb = focus ? (focus.tokensBreakdown || {}) : (d.tokensBreakdown || {});

  const subCap = document.getElementById('modelSubCaption');
  if (subCap) {
    const pSrc = d.rules?.pricingSource || 'builtin';
    subCap.textContent = focus
      ? (lang === 'zh' ? focus.name + ' · 三级定价 (' + pSrc + ')' : focus.name + ' · ' + pSrc)
      : (lang === 'zh' ? '三级定价 (' + pSrc + ') · $/1M In/Out/Cache' : '3-tier (' + pSrc + ') · $/1M');
  }
  const ml = document.getElementById('modelList');
  const estTip = lang === 'zh' ? '未知新模型枚举，按保守参考单价估算' : 'Fallback model pricing';
  if (!models.length) {
    ml.innerHTML = '<div style="color:var(--muted);font-size:12px;padding:12px 0">' + (lang === 'zh' ? '当前窗口暂无模型使用记录' : 'No model usage in this window yet') + '</div>';
  } else {
    ml.innerHTML = models.slice(0, 5).map((m, i) => {
      const c = CURSOR_TIMELINE_COLORS[i % CURSOR_TIMELINE_COLORS.length];
      const barPct = m.usd > 0 ? Math.max(2, Math.min(100, m.sharePct)) : 0;
      const rateStr = m.rate ? fmtRateShort(m.rate) : '';
      const metaLeft = (m.tokens > 0 ? fmtTok(m.tokens) : '') + (m.steps > 0 ? (m.tokens > 0 ? ' · ' : '') + m.steps + (lang === 'zh' ? ' 轮' : ' steps') : '');
      const rowTitle = rateStr ? (lang === 'zh' ? '生效单价 (每 1M In/Out/Cache)：' : 'Rate per 1M: ') + rateStr : '';
      return '<div title="' + esc(rowTitle) + '">' +
        '<div class="model-row">' +
          '<span class="model-name"><span class="dot" style="background:' + c + '"></span><span class="model-name-text">' + esc(m.model) + (m.isEstimated ? ' <span class="ntag ntag-gray" title="' + esc(estTip) + '">est</span>' : '') + '</span></span>' +
          '<span class="mono" style="font-size:11.5px;white-space:nowrap;flex-shrink:0"><strong style="color:var(--ink);font-weight:500">' + fmtPct(m.sharePct, m.usd) + '</strong> <span style="color:var(--muted)">(' + fmtUsd(m.usd) + ')</span></span>' +
        '</div>' +
        '<div class="meter-track"><div class="meter-fill" style="width:' + barPct + '%;background:' + c + '"></div></div>' +
        (metaLeft || rateStr ? '<div class="model-meta mono"><span>' + esc(metaLeft) + '</span><span>' + esc(rateStr) + '</span></div>' : '') +
      '</div>';
    }).join('');
  }

  // Token Composition Strip using Cursor Timeline Pastels (#9fc9a2 mint, #9fbbe0 blue, #dfa88f peach)
  const tokEl = document.getElementById('tokenMixBar');
  if (tb.totalTokens > 0) {
    const inPct = Math.round((tb.inputTokens / tb.totalTokens) * 1000) / 10;
    const outPct = Math.round((tb.outputTokens / tb.totalTokens) * 1000) / 10;
    const cachePct = Math.max(0, Math.round((tb.cacheReadTokens / tb.totalTokens) * 1000) / 10);
    const thinkPart = (tb.thinkingTokens || 0) > 0
      ? '<span class="legend-item"><span class="dot" style="width:6px;height:6px;background:var(--tl-edit)"></span>Think ' + fmtTok(tb.thinkingTokens) + '</span>'
      : '';
    tokEl.innerHTML =
      '<div class="tok-strip">' +
        '<div class="tok-strip-head">' +
          '<span style="font-weight:500;color:var(--body)">' + esc(lang === 'zh' ? 'Token 构成' : 'Token mix') + '</span>' +
          '<span class="mono" style="color:var(--good)">' + (tb.cacheHitPct || 0) + '% ' + esc(lang === 'zh' ? '缓存命中' : 'cache hit') + '</span>' +
        '</div>' +
        '<div class="tok-bar">' +
          (tb.cacheReadTokens > 0 ? '<span style="width:' + Math.max(1, cachePct) + '%;background:var(--tl-grep)" title="Cache Read ' + fmtTok(tb.cacheReadTokens) + ' (' + fmtUsd(tb.cacheReadUsd) + ')"></span>' : '') +
          (tb.inputTokens > 0 ? '<span style="width:' + Math.max(1, inPct) + '%;background:var(--tl-read)" title="Input ' + fmtTok(tb.inputTokens) + ' (' + fmtUsd(tb.inputUsd) + ')"></span>' : '') +
          (tb.outputTokens > 0 ? '<span style="width:' + Math.max(1, outPct) + '%;background:var(--tl-thinking)" title="Output ' + fmtTok(tb.outputTokens) + ' (' + fmtUsd(tb.outputUsd) + ')"></span>' : '') +
        '</div>' +
        '<div class="tok-legend mono">' +
          '<span class="legend-item"><span class="dot" style="width:6px;height:6px;background:var(--tl-grep)"></span>Cache ' + fmtTok(tb.cacheReadTokens) + '</span>' +
          '<span class="legend-item"><span class="dot" style="width:6px;height:6px;background:var(--tl-read)"></span>In ' + fmtTok(tb.inputTokens) + '</span>' +
          '<span class="legend-item"><span class="dot" style="width:6px;height:6px;background:var(--tl-thinking)"></span>Out ' + fmtTok(tb.outputTokens) + '</span>' +
          thinkPart +
        '</div>' +
      '</div>';
  } else {
    tokEl.innerHTML = '';
  }
}
`;
