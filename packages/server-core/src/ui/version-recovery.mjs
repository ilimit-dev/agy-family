// This renderer is embedded in the browser script. Its only dynamic instruction
// fields are a validated partial device ID and dotted release numbers.
export function renderVersionReports(reports, collapsible = true) {
  const zh = lang === 'zh';
  const visible = (reports || []).filter(d => d.status !== 'ok');
  if (!visible.length) return '';
  const count = visible.filter(d => d.status !== 'recovered').length;
  const rows = visible.map(d => {
      const suffix = /^[a-z0-9_-]{4,31}$/i.test(d.suffix) ? d.suffix : '';
      const version = safeVersion(d.version) || (zh ? '未知' : 'unknown');
      const minimum = safeVersion(d.minVersion) || (zh ? '未设置' : 'unset');
      const state = d.status === 'blocked' ? (zh ? '同步受阻' : 'Sync blocked')
        : d.status === 'recovered' ? (zh ? '已恢复同步' : 'Sync restored') : (zh ? '需要更新' : 'Update needed');
      let row = '<div class="dev-item"><strong>' + state + '</strong> · #' + (suffix || '?') +
        (zh ? ' · 上报版本 ' : ' · Reported ') + version + (zh ? ' · 家庭最低版本 ' : ' · Minimum ') + minimum +
        (zh ? ' · 观测时间 ' : ' · Observed ') + esc(new Date(d.observedAt).toLocaleString());
      if (d.blockedAt) row += (zh ? ' · 最近记录的拦截 ' : ' · Last recorded block ') + esc(new Date(d.blockedAt).toLocaleString());
      if (d.status === 'recovered') return row + '</div>';
      if (!suffix) return row + (zh ? ' · 请先人工核对设备，暂停操作。' : ' · Verify device identity before continuing.') + '</div>';
      const guide = zh
        ? '请先让我用 agy-family info 核对本机设备标识末尾为 ' + suffix + '。上次上报版本为 ' + version + '，家庭最低要求为 ' + minimum + '。用 agy-family --version 检查实际版本。如果低于要求，征得我同意后运行 agy-family update。再次检查版本，达标后运行 agy-family sync 验证。若失败，请告诉我失败在哪一步。'
        : 'Ask me to confirm with agy-family info that this device ID ends in ' + suffix + '. Reported version: ' + version + '. Family minimum: ' + minimum + '. Check agy-family --version. If below the minimum, ask my permission before running agy-family update. Check the version again, then run agy-family sync to verify. Report the failed step if any.';
      return row + '<div>' + (zh ? '请在目标设备上运行 ' : 'Run on the target device ') +
        '<button type="button" data-recovery-copy="agy-family update">' + (zh ? '复制更新命令' : 'Copy update command') + '</button> ' +
        '<button type="button" data-recovery-copy="' + esc(guide) + '">' + (zh ? '复制给 AI 的更新说明' : 'Copy instructions for AI') + '</button></div></div>';
    }).join('');
  return collapsible ? '<details><summary>' + count + (zh ? ' 台设备需要更新' : ' devices need updating') + '</summary>' + rows + '</details>' : rows;
}
