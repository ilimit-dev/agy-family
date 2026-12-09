// Dashboard HTML body shell: topbar, KPI strip, workspace panes, modals, and toast container.

export function renderBodyMarkup({ safeTitle, faviconSvg }) {
  return `<body>
<div class="top-progress" id="topProgress" aria-hidden="true"><div class="top-progress-bar"></div></div>
<header class="topbar">
  <div class="brand-cluster">
    <div class="brand-mark" aria-hidden="true">${faviconSvg}</div>
    <h1 class="brand-title" id="boardTitle">${safeTitle}</h1>
    <button type="button" class="version-pill mono" id="boardVersionBadge" title="当前版本 v0.6.53 · 点击查看更新方式">v0.6.53</button>
    <span class="sync-pill">
      <span class="sync-dot" id="syncDot"></span>
      <span id="updatedLine">--:--</span>
      <span class="sync-sep" aria-hidden="true">·</span>
      <select class="refresh-select" id="autoRefreshSelect" data-compact="true" aria-label="自动刷新间隔" title="自动刷新间隔">
        <option value="5">5s</option>
        <option value="10">10s</option>
        <option value="15">15s</option>
        <option value="30" selected>30s</option>
        <option value="60">1m</option>
        <option value="300">5m</option>
        <option value="0">关闭</option>
      </select>
      <button class="icon-refresh" id="refreshBtn" title="Refresh" aria-label="Refresh">
        <svg width="11" height="11" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M13.5 8A5.5 5.5 0 1 1 11.9 4.1M13.5 2.5V5.2H10.8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>
        </svg>
      </button>
    </span>
  </div>

  <div class="header-controls">
    <div class="range-picker" id="rangePicker">
      <button type="button" class="range-trigger" id="rangeTrigger" aria-haspopup="dialog" aria-expanded="false">
        <svg class="range-ico" width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <rect x="2" y="3.2" width="12" height="10.8" rx="2" stroke="currentColor" stroke-width="1.4"/>
          <path d="M2 6.5H14M5.3 1.8V4.2M10.7 1.8V4.2" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>
        </svg>
        <span class="range-label" id="rangeLabel">今日</span>
        <span class="range-dates mono" id="rangeDates"></span>
        <svg class="range-chev" width="11" height="11" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M4.5 6.5L8 10L11.5 6.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
        </svg>
      </button>
      <div class="range-popover" id="rangePopover" role="dialog" aria-label="Date range">
        <div class="range-presets" id="periodPresets">
          <div class="range-presets-title" id="rangePresetsTitle">快捷范围</div>
          <button type="button" data-p="today" class="active" data-i18n="today">今日</button>
          <button type="button" data-p="yesterday" id="presetYesterdayBtn">昨日</button>
          <button type="button" data-p="7d" data-i18n="week">近 7 天</button>
          <button type="button" data-p="cycle" data-i18n="cycle">本周期</button>
          <button type="button" data-p="30d" data-i18n="days30">30 天</button>
        </div>
        <div class="range-cal">
          <div class="cal-head">
            <button type="button" class="cal-nav-btn" id="calPrevBtn" aria-label="Previous month">‹</button>
            <span class="cal-month-title mono" id="calMonthTitle"></span>
            <button type="button" class="cal-nav-btn" id="calNextBtn" aria-label="Next month">›</button>
          </div>
          <div class="cal-weekdays" id="calWeekdays"></div>
          <div class="cal-days" id="calDays"></div>
          <div class="cal-foot">
            <span class="cal-summary mono" id="calSummary"></span>
            <button type="button" class="btn btn-primary btn-sm" id="calApplyBtn">应用</button>
          </div>
        </div>
      </div>
    </div>
    <div class="seg-group" id="sourceFilter">
      <button data-src="all" class="active" data-i18n="srcAll">全部</button>
      <button data-src="desktop" data-i18n="srcIde">桌面 IDE</button>
      <button data-src="cli">CLI</button>
      <button data-src="orca" hidden>Orca</button>
      <button data-src="t3code" hidden>T3 Code</button>
      <button data-src="acp" hidden>ACP</button>
    </div>
  </div>

  <div class="header-actions">
    <button class="btn" id="guideBtn" data-i18n="guideBtn">加入指南</button>
    <button class="btn" id="exportCsvBtn">
      <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <path d="M8 2.5V10M8 10L5 7.2M8 10L11 7.2M2.5 11.5V12.8C2.5 13.2 2.8 13.5 3.2 13.5H12.8C13.2 13.5 13.5 13.2 13.5 12.8V11.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>
      <span data-i18n="exportCsv">导出 CSV</span>
    </button>
    <button class="btn btn-ghost" id="langBtn">EN</button>
    <button class="btn btn-ghost" id="themeBtn" aria-label="Toggle theme"></button>
    <a class="btn btn-ghost" id="githubNavBtn" href="https://github.com/xy-tuoren/agy-family" target="_blank" rel="noopener noreferrer" title="GitHub · xy-tuoren/agy-family" aria-label="GitHub repository">
      <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
        <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z"/>
      </svg>
    </a>
    <button class="btn btn-primary" id="adminBtn" data-i18n="admin">家庭组管理</button>
  </div>
</header>

<main class="shell" id="app">
  <!-- Optional Single-Line Reconciliation Notice -->
  <div class="callout" id="reconcileBanner"></div>
  <div class="callout" role="status" id="coverageBanner"></div>

  <!-- Row 1: 4 Crisp Cursor Metric Cards -->
  <section class="kpi-grid">
    <button type="button" class="kpi-card clickable" id="masterQuotaBtn">
      <div class="kpi-head">
        <span id="kpiMasterTitle" data-i18n="kpiMaster">主号订阅额度</span>
        <span id="kpiMasterMeta" class="mono" style="font-size:11px;color:var(--primary)" data-i18n="bindMasterLink">立即同步</span>
      </div>
      <div id="kpiMasterBody">
        <div class="kpi-val-row"><div class="kpi-val">—</div></div>
      </div>
      <div class="kpi-sub mono" id="kpiMasterSub"></div>
    </button>

    <div class="kpi-card">
      <div class="kpi-head">
        <span id="heroEyebrow" data-i18n="heroSpend">今日家庭组总用量</span>
        <span class="mono" id="heroPacingReset" style="color:var(--muted)"></span>
      </div>
      <div class="kpi-val-row">
        <div class="kpi-val" id="heroTotalUsd">0 Tokens</div>
        <span class="delta-badge mono" id="heroDeltaBadge" style="display:none"></span>
      </div>
      <div class="kpi-sub mono" id="heroCapContext"></div>
    </div>

    <div class="kpi-card">
      <div class="kpi-head">
        <span data-i18n="kpiQuota">配额状态</span>
        <span class="mono" id="kpiSeatsBadge">0 / 6</span>
      </div>
      <div class="kpi-val-row" id="kpiQuotaMain"></div>
      <div class="kpi-sub" id="kpiQuotaSub"></div>
    </div>

    <div class="kpi-card">
      <div class="kpi-head">
        <span data-i18n="kpiCache">缓存命中与端侧</span>
        <span class="mono" id="kpiClientSplit"></span>
      </div>
      <div class="kpi-val-row">
        <div class="kpi-val" id="kpiCacheVal">—</div>
      </div>
      <div class="kpi-sub mono" id="kpiCacheSub"></div>
    </div>
  </section>

  <!-- Row 2: Left Member Ledger + Right Telemetry Stack -->
  <section class="workspace-grid">
    <div class="panel-card">
      <div class="panel-load-line" aria-hidden="true"></div>
      <div class="panel-head">
        <div class="panel-title-wrap">
          <h2 class="panel-h2" data-i18n="membersPanelTitle">成员配额与已上报用量</h2>
          <span class="panel-caption" id="rulesLine"></span>
        </div>
      </div>
      <div class="ribbon-strip" id="ribbonStrip">
        <div class="ribbon-track" id="shareRibbon"></div>
        <div class="legend-list" id="shareLegend"></div>
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr id="memberTableHead">
              <th class="sortable" data-sort="active"><span data-i18n="colMember">家庭成员</span><span class="sort-ind"></span></th>
              <th class="col-cap sortable" data-sort="cap"><span data-i18n="colCap">分配份额与进度</span><span class="sort-ind"></span></th>
              <th class="col-share c sortable active-sort" data-sort="usd"><span data-i18n="colUsd">已上报用量占比</span><span class="sort-ind">↓</span></th>
              <th class="col-tok c sortable" data-sort="tokens"><span data-i18n="colTokens">Tokens / 轮次</span><span class="sort-ind"></span></th>
              <th class="col-model c" data-i18n="colMix">主要模型与端</th>
            </tr>
          </thead>
          <tbody id="memberRows"></tbody>
        </table>
      </div>
    </div>

    <div class="telemetry-col">
      <div class="panel-card">
        <div class="panel-load-line" aria-hidden="true"></div>
        <div class="panel-head">
          <div style="display:flex;align-items:center;gap:4px 8px;flex-wrap:wrap;min-width:0">
            <h2 class="panel-h2" id="chartHeading" data-i18n="hourlyTitle">最近 24 小时用量占比节律</h2>
            <button type="button" id="telemetryFocusChip" class="focus-chip" style="display:none"></button>
          </div>
          <div class="seg-group" id="chartModeTabs">
            <button data-mode="hourly" class="active" data-i18n="chart24h">24 小时</button>
            <button data-mode="daily" data-i18n="chartDaily">按日走势</button>
          </div>
        </div>
        <div class="panel-body">
          <div class="svg-wrap">
            <div class="chart-tip mono" id="chartTip"></div>
            <svg class="svg-chart" id="hourlyChart" viewBox="0 0 560 150"></svg>
          </div>
        </div>
      </div>

      <div class="panel-card">
        <div class="panel-head">
          <h2 class="panel-h2" data-i18n="modelTitle">模型使用占比</h2>
          <span class="panel-caption" id="modelSubCaption" data-i18n="modelSub">三级缓存定价 · 金额仅作参考</span>
        </div>
        <div class="panel-body">
          <div class="model-list" id="modelList"></div>
          <div id="tokenMixBar"></div>
        </div>
      </div>
    </div>
  </section>

  <footer class="foot">
    <span data-i18n="privacyNote">隐私承诺：客户端仅只读扫描本地 SQLite 数值元数据，绝不上传 Prompt、代码、文件路径或 Google 凭据。</span>
    <span class="foot-right mono">
      <a class="foot-link" id="footerGithubLink" href="https://github.com/xy-tuoren/agy-family" target="_blank" rel="noopener noreferrer">GitHub</a>
      <span aria-hidden="true">·</span>
      <span id="footerVersion">agy-family v0.6.53 · MIT</span>
    </span>
  </footer>
</main>

<!-- Onboarding Guide Modal -->
<div class="overlay" id="guideOverlay">
  <div class="modal-card">
    <div class="modal-head">
      <h2 data-i18n="guideTitle">30 秒加入家庭组（零隐私泄露）</h2>
      <button class="btn btn-ghost btn-icon" id="closeGuide" title="Close" aria-label="Close">✕</button>
    </div>
    <div id="guideBody"></div>
  </div>
</div>

<!-- Cursor Settings-Style 2-Pane Family Manager Modal -->
<div class="overlay" id="adminOverlay">
  <div class="settings-modal is-locked" id="adminModal">
    <aside class="settings-sidebar" id="adminSidebar">
      <div>
        <div class="sidebar-head">
          <div class="sidebar-title" data-i18n="adminPanel">家庭组管理</div>
          <div class="sidebar-sub mono" id="memberSeatsHint">Google Family · max 6</div>
        </div>
        <nav class="sidebar-nav" id="adminTabs">
          <button data-tab="members" class="active"><span data-i18n="tabMembers">家庭成员</span></button>
          <button data-tab="master"><span data-i18n="tabMaster">主号订阅</span></button>
          <button data-tab="rules"><span data-i18n="tabRules">配额与规则</span></button>
          <button data-tab="notify"><span data-i18n="tabNotify">通知设置</span></button>
          <button data-tab="audit"><span data-i18n="tabAudit">防篡改审计</span></button>
        </nav>
      </div>
      <div>
        <button class="btn btn-sm" id="adminLockBtn" style="width:100%;display:none" data-i18n="lock">锁定退出</button>
        <div class="sidebar-ver mono" id="adminSidebarVersion">v0.6.53</div>
      </div>
    </aside>

    <div class="settings-main">
      <div class="settings-topbar">
        <span class="settings-pane-title" id="adminActiveTitle" data-i18n="adminPanel">家庭组管理</span>
        <button class="btn btn-ghost btn-icon" id="closeAdmin" title="Close" aria-label="Close">✕</button>
      </div>

      <div id="adminAuthBox" class="settings-body">
        <div class="admin-auth-card">
          <div style="font-size:15px;font-weight:600;margin-bottom:6px" data-i18n="unlockHead">解锁家庭组管理控制台</div>
          <div style="font-size:12.5px;color:var(--muted);margin-bottom:14px" data-i18n="adminKeyLbl">输入部署时生成的管理员密钥 (AGY_FAMILY_ADMIN_KEY)</div>
          <div class="field">
            <input type="password" id="adminKeyInput" class="mono" placeholder="adm_..." />
          </div>
          <button class="btn btn-primary" id="adminLoginBtn" data-i18n="unlock">解锁控制台</button>
          <div id="adminAuthErr" class="msg-line" style="color:var(--danger)"></div>
        </div>
      </div>

      <div id="adminLoadingBox" class="admin-loading-box" role="status" aria-live="polite">
        <span class="inline-spin" aria-hidden="true"></span>
        <span id="adminLoadingText">正在加载家庭组管理数据...</span>
      </div>

      <div id="adminContent" class="settings-body" style="display:none">
        <!-- Tab 1: Members -->
        <div class="tab-pane active" id="pane-members">
          <div class="sec-h" data-i18n="addMember">添加家庭成员</div>
          <div class="row-2">
            <div class="field"><label data-i18n="name">成员姓名 / 昵称</label><input id="newMemberName" placeholder="如：小明" /></div>
            <div class="field">
              <label data-i18n="roleLbl">家庭组角色</label>
              <select id="newMemberRole">
                <option value="member" data-i18n="roleMember">家庭成员</option>
                <option value="manager" data-i18n="roleManager">家庭组管理员</option>
              </select>
            </div>
          </div>
          <div class="row-2">
            <div class="field">
              <label data-i18n="color">标识色</label>
              <div class="color-row">
                <div class="color-dots" id="colorPresets">
                  <button type="button" class="color-dot active" data-pick-color="#f54e00" style="background:#f54e00" aria-label="Cursor Orange"></button>
                  <button type="button" class="color-dot" data-pick-color="#1f8a65" style="background:#1f8a65" aria-label="Emerald"></button>
                  <button type="button" class="color-dot" data-pick-color="#3b7dd8" style="background:#3b7dd8" aria-label="Cobalt"></button>
                  <button type="button" class="color-dot" data-pick-color="#8b5cf6" style="background:#8b5cf6" aria-label="Violet"></button>
                  <button type="button" class="color-dot" data-pick-color="#c08532" style="background:#c08532" aria-label="Gold"></button>
                  <button type="button" class="color-dot" data-pick-color="#cf2d56" style="background:#cf2d56" aria-label="Crimson"></button>
                </div>
                <span class="color-sep"></span>
                <span class="color-custom" title="Custom color"><input id="newMemberColor" type="color" value="#f54e00" /></span>
              </div>
            </div>
            <div class="field">
              <label data-i18n="quotaPctLbl">配额比例 (%) · 留空自动均分</label>
              <input id="newQuotaPct" class="mono" type="number" min="1" max="100" step="0.5" placeholder="留空 = 自动均分剩余份额" />
            </div>
          </div>
          <div class="field">
            <label data-i18n="emailLbl">家庭组 Google 邮箱（选填 · 默认在看板展示，可在规则中开启脱敏遮挡；切其他号自动免计）</label>
            <input id="newMemberEmail" class="mono" type="email" autocomplete="off" placeholder="如：alice@gmail.com（留空则不校验账号，服务端绝不存明文）" />
          </div>
          <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
            <button class="btn btn-primary" id="createMemberBtn" data-i18n="genInvite">创建成员并生成邀请码</button>
            <span id="quotaAllocHint" class="mono" style="font-size:11.5px;color:var(--muted)"></span>
            <span id="createMemberErr" style="font-size:12px;color:var(--danger)"></span>
          </div>
          <div id="newInviteOut" style="display:none" class="invite-box mono"></div>

          <div class="sec-h" data-i18n="memberList">已添加成员</div>
          <div id="adminMemberList"></div>
        </div>

        <!-- Tab 2: Master Subscription Quota -->
        <div class="tab-pane" id="pane-master">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px;flex-wrap:wrap">
            <div class="sec-h" data-i18n="masterQuotaHead" style="margin:0">主号实时订阅额度</div>
            <button type="button" class="btn btn-sm btn-danger" id="clearMasterQuotaBtn" style="display:none" data-i18n="clearMasterQuota">清除记录</button>
          </div>
          <div id="adminMasterQuotaView"></div>

          <div class="sec-h" data-i18n="masterQuickSyncHead">立即同步订阅额度</div>
          <div class="guide-card" style="margin-bottom:0">
            <div style="font-size:12px;color:var(--body);line-height:1.55" id="masterCliGuideDesc">
              已加入家庭组的成员（桌面 IDE 与 CLI 通用）会在每次自动同步时随用量一并上传 5h / 每周订阅余量，并按「配额与规则」中的同步间隔自动刷新。如需立刻强制刷新并上传，在任意已加入电脑运行：
            </div>
            <div style="display:flex;align-items:center;gap:8px;margin-top:8px">
              <div class="code-block mono" style="flex:1;margin:0" id="masterCliCmd">agy-family sync --refresh-quota</div>
              <button type="button" class="btn" id="copyMasterCmdBtn" style="flex-shrink:0" data-i18n="copyCmd">复制</button>
            </div>
          </div>
        </div>

        <!-- Tab 3: Rules & Notifications -->
        <div class="tab-pane" id="pane-rules">
          <div style="font-size:12px;color:var(--body);background:var(--canvas-soft);border:1px solid var(--hairline);border-radius:var(--r-md);padding:9px 12px;margin-bottom:12px;line-height:1.5" data-i18n="rulesNote">
            遵循 Google 家庭组规则（最多 6 人：1 位主号 + 最多 5 位家庭成员）。成员总额 100%：支持手动指定单人比例，未指定成员自动继承剩余份额；限额随主号周额度重置自动归零，历史用量永久保留。
          </div>
          <div class="field"><label data-i18n="boardNameLbl">家庭组看板名称</label><input id="setBoardTitle" /></div>
          <div class="row-2">
            <div class="field">
              <label data-i18n="syncIntervalLbl">组员同步间隔（秒）</label>
              <input id="setSyncInterval" class="mono" type="number" min="15" max="3600" step="1" />
            </div>
            <div class="field">
              <label data-i18n="syncIntervalHintLbl">同步说明</label>
              <div id="syncIntervalHint" style="font-size:12px;color:var(--body);line-height:1.45;min-height:34px;display:flex;align-items:center" data-i18n="syncIntervalHint">Stop hook 与 sync --watch 共用（最低 15 秒）。用量和订阅额度同一次上传，未同步前默认 180 秒。</div>
            </div>
          </div>
          <div class="field">
            <label data-i18n="overQuotaActionLbl">超额客户端管控策略（IDE / App / CLI 生效）</label>
            <select id="setOverQuotaAction">
              <option value="notify">仅通知（超额发提醒，不自动拦截 · 默认）</option>
              <option value="auto-lock">超额自动锁（超额后在客户端拦截停用，重置自动恢复）</option>
              <option value="manual-lock">仅手动锁（仅拦截管理员手动锁定的成员）</option>
            </select>
            <div style="font-size:11.5px;color:var(--muted);margin-top:4px;line-height:1.45" data-i18n="overQuotaActionHint">仅作用于家庭组绑定账号（切个人号自动放行、主号/管理员默认豁免）；绕过本地拦截继续消耗将触发 lock.bypassed 高危告警。</div>
          </div>
          <div class="field">
            <label data-i18n="accessModeLbl">看板访问权限</label>
            <select id="setAccessMode">
              <option value="cli-only">仅限 CLI / 成员登录（推荐 · 零密码 · agy-family open）</option>
              <option value="public">公开只读（知道网址即可查看看板）</option>
            </select>
          </div>
          <div class="row-2">
            <div class="field">
              <label data-i18n="maskEmailLbl">页面邮箱显示</label>
              <select id="setMaskEmail">
                <option value="true">默认脱敏（如 xy***@gmail.com）</option>
                <option value="false">向看板访问者显示完整邮箱</option>
              </select>
            </div>
            <div class="field">
              <label data-i18n="maskIpLbl">页面 IP 显示</label>
              <select id="setMaskIp">
                <option value="true">默认脱敏（如 104.233.*.*）</option>
                <option value="false">向看板访问者显示完整 IP</option>
              </select>
            </div>
          </div>

          <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:9px 12px;margin-bottom:10px;border-radius:var(--r-md);background:var(--canvas-soft);border:1px solid var(--hairline);flex-wrap:wrap">
            <div style="min-width:0;flex:1 1 260px">
              <div style="font-size:12px;font-weight:600;color:var(--ink)" data-i18n="pricingTierLbl">三级缓存定价（自定义 → models.dev / LiteLLM 实时同步 → 内置兜底）</div>
              <div id="pricingCacheStatus" class="mono" style="font-size:11px;color:var(--muted);margin-top:2px;line-height:1.4">—</div>
            </div>
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;flex-shrink:0">
              <button type="button" class="btn btn-sm" id="togglePricingEditorBtn">查看 / 自定义单价</button>
              <button type="button" class="btn btn-sm" id="syncPricingBtn" data-i18n="syncPricingBtn">同步最新定价</button>
            </div>
          </div>

          <div id="pricingEditorBox" class="pricing-editor">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
              <input id="pricingSearchInput" placeholder="搜索模型（如 gemini-4 / opus / flash）" style="flex:1;min-width:160px;height:30px;padding:0 9px;font-size:12px;border-radius:6px;border:1px solid var(--hairline-strong);background:var(--canvas-soft);color:var(--ink)" />
              <span class="mono" style="font-size:11px;color:var(--muted)">$/1M · In / Out / Cache</span>
            </div>
            <div id="pricingEditorList" class="pricing-list"></div>
          </div>

          <details class="adv-details" id="advancedRulesDetails">
            <summary id="advancedRulesSummary">高级设置（时区 / 预警 / 离线 / 最低版本门禁 / 查看密码）</summary>
            <div class="adv-details-body">
              <div class="row-2">
                <div class="field"><label data-i18n="warnPct">份额预警比例 (%)</label><input id="setWarnPct" class="mono" type="number" min="10" max="100" /></div>
                <div class="field"><label data-i18n="offlineHrs">离线判定 (h)</label><input id="setOfflineHrs" class="mono" type="number" min="1" max="720" /></div>
              </div>
              <div class="row-2">
                <div class="field">
                  <label data-i18n="tzLbl">统计时区</label>
                  <select id="setTimezone">
                    <option value="480">UTC+8 (北京 / 新加坡 / 香港)</option>
                    <option value="540">UTC+9 (东京 / 首尔)</option>
                    <option value="0">UTC+0 (伦敦 / UTC)</option>
                    <option value="-300">UTC-5 (美东 EST)</option>
                    <option value="-480">UTC-8 (美西 PST)</option>
                    <option value="60">UTC+1 (中欧 CET)</option>
                  </select>
                </div>
                <div class="field">
                  <label data-i18n="viewKeyLbl">家庭组查看密码（留空公开）</label>
                  <input id="setViewKey" class="mono" placeholder="留空不加密" />
                </div>
              </div>
              <div class="field">
                <label data-i18n="minClientVerLbl">最低客户端版本门禁（留空不限制 · 防降级绕过检测）</label>
                <input id="setMinClientVer" class="mono" placeholder="例如 0.6.53（低于该版本的同步将被拒收并提示升级）" />
              </div>
            </div>
          </details>

          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:6px;align-items:center">
            <button class="btn btn-primary" id="saveSettingsBtn" data-i18n="save">保存配置</button>
            <span id="settingsMsg" class="msg-line" style="margin:0;color:var(--good)"></span>
          </div>
        </div>

        <!-- Tab 4: Notification Settings -->
        <div class="tab-pane" id="pane-notify">
          <div style="font-size:12px;color:var(--body);background:var(--canvas-soft);border:1px solid var(--hairline);border-radius:var(--r-md);padding:9px 12px;margin-bottom:12px;line-height:1.5" id="notifyIntro" data-i18n="notifyIntro">
            配置飞书、钉钉、企业微信、Telegram、Discord 或自定义 HTTPS Webhook，在成员配额预警/超额、主号周额度偏低、成员离线或触发防篡改告警时自动推送群通知。
          </div>
          <div class="sec-h" style="margin-top:0" data-i18n="notifySubhead">群通知（Webhook）</div>
          <div class="row-2">
            <div class="field">
              <label data-i18n="webhookTypeLbl">平台</label>
              <select id="setWebhookType">
                <option value="auto">自动识别</option>
                <option value="feishu">飞书 / Lark</option>
                <option value="dingtalk">钉钉</option>
                <option value="wecom">企业微信</option>
                <option value="telegram">Telegram</option>
                <option value="discord">Discord</option>
                <option value="generic">Generic JSON</option>
              </select>
            </div>
            <div class="field"><label>HTTPS Webhook URL</label><input id="setWebhookUrl" class="mono" placeholder="https://..." /></div>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:4px;margin-bottom:14px;align-items:center">
            <button type="button" class="btn btn-primary" id="saveNotifyBtn" data-i18n="saveNotify">保存通知设置</button>
            <button type="button" class="btn" id="testWebhookBtn" data-i18n="testWebhook">发送测试通知</button>
            <span id="notifyMsg" class="msg-line" style="margin:0;color:var(--good)"></span>
          </div>

          <div class="sec-h" data-i18n="alertsTitle">近期通知记录</div>
          <div id="adminAlertsList" class="log-list"></div>
        </div>

        <!-- Tab 5: Integrity Audit -->
        <div class="tab-pane" id="pane-audit">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px;flex-wrap:wrap">
            <div class="sec-h" data-i18n="integrityTitle" style="margin:0">防篡改审计与离线巡检</div>
            <div style="display:flex;gap:6px">
              <button class="btn btn-sm" id="checkOfflineBtn" data-i18n="checkOffline">立即检查离线</button>
              <button class="btn btn-sm btn-danger" id="clearIntegrityBtn" data-i18n="clearIntegrity">清空记录</button>
            </div>
          </div>
          <div id="offlineCheckMsg" class="msg-line" style="margin-top:0;margin-bottom:8px;color:var(--primary)"></div>
          <div id="adminAuditDiag"></div>
          <div id="adminIntegrityList" class="log-list"></div>
        </div>
      </div>
    </div>
  </div>
</div>

<div class="cselect-menu" id="agfSelectMenu" role="listbox" aria-hidden="true"></div>

<div class="confirm-overlay" id="confirmOverlay" role="dialog" aria-modal="true" aria-labelledby="confirmTitle">
  <div class="confirm-card">
    <div class="confirm-head">
      <div class="confirm-ico" aria-hidden="true">
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
          <path d="M8 2.2L14.2 13.2H1.8L8 2.2Z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/>
          <path d="M8 6.4V9.5M8 11.4V11.6" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
        </svg>
      </div>
      <div>
        <div class="confirm-title" id="confirmTitle">确认操作</div>
        <div class="confirm-msg" id="confirmMsg"></div>
      </div>
    </div>
    <div class="confirm-actions">
      <button type="button" class="btn btn-sm" id="confirmCancelBtn">取消</button>
      <button type="button" class="btn btn-sm btn-danger" id="confirmOkBtn">确认</button>
    </div>
  </div>
</div>

<div class="toast" id="toast" role="status" aria-live="polite"><span class="toast-dot"></span><span id="toastText"></span></div>
`;
}
