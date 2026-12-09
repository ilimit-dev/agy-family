// Loaded only by the disposable VM's systemd drop-in. Each boundary kills the real service once.
const fs = require('node:fs');
const child = require('node:child_process');
const {syncBuiltinESMExports} = require('node:module');
const dir = '/var/lib/agy-family/private/faults/';
function hit(name) {
  try { fs.unlinkSync(dir + name); } catch (e) { if (e.code === 'ENOENT') return; throw e; }
  process.kill(process.pid,'SIGKILL');
}
const rename = fs.renameSync;
fs.renameSync = function(from,to) {
  rename(from,to);
  if (to.endsWith('/journal.json')) {
    const phase = JSON.parse(fs.readFileSync(to))?.phase;
    if (phase === 'commit') hit('commit');
    if (phase === 'claim') hit('journal');
    if (phase === 'switch') hit('switch-intent');
  }
  if (from.endsWith('/.staging')) hit('stage');
  if (to.endsWith('/active.json')) hit('switch');
};
const exec = child.execFileSync;
child.execFileSync = function(cmd,...args) {
  if (cmd === '/usr/bin/python3') hit('verified');
  const checking = cmd === '/usr/bin/agy-family' && JSON.parse(fs.readFileSync('/var/lib/agy-family/private/journal.json'))?.phase === 'switch';
  if (checking) hit('restart');
  const result = exec(cmd,...args);
  if (checking) hit('health');
  return result;
};
syncBuiltinESMExports();
const fetchOriginal = global.fetch;
global.fetch = async (...args) => {
  const response = await fetchOriginal(...args);
  if (String(args[0]).endsWith('/artifact.tgz')) hit('download');
  if (String(args[0]).endsWith('/acks') && response.ok) hit('ack');
  return response;
};
