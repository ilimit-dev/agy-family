// Run as root ONLY inside a disposable systemd guest containing the installed test package.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createServer} from 'node:http';
import {execFileSync,spawn} from 'node:child_process';
import {resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {createApp} from '../../packages/server-core/src/index.mjs';
import {randomHex} from '../../packages/server-core/src/crypto.mjs';
import {createSqliteAdapter} from '../../packages/server-node/src/db-sqlite.mjs';

assert.equal(process.argv[2], '--disposable-guest');
assert.equal(fs.readFileSync('/proc/1/comm','utf8').trim(),'systemd');
const bundles = resolve(process.argv[3]);
const lib = '/usr/lib/agy-family';
const state = '/var/lib/agy-family';
const priv = state + '/private';
const read = path => JSON.parse(fs.readFileSync(path));
const command = (cmd,...args) => execFileSync(cmd,args,{encoding:'utf8'}).trim();
const unit = 'agy-family-machine.service';
const restart = () => command('systemctl','restart',unit);
async function until(check, label) {
  const deadline = Date.now()+90000;
  while (Date.now()<deadline) {
    if (await check()) return;
    await delay(150);
  }
  throw Error('timeout: ' + label + ' ' + fs.readFileSync(state+'/status.json'));
}
const app = createApp({db:createSqliteAdapter(),adminKey:'ephemeral-test'});
let offline = false, corrupt = false;
const server = createServer(async (req,res) => {
  if (offline) { req.socket.destroy(); return; }
  if (!req.url.startsWith('/api/')) {
    const file = bundles + req.url;
    const bytes = fs.readFileSync(file);
    if (corrupt && file.endsWith('/artifact.tgz')) bytes[0] ^= 1;
    return res.end(bytes);
  }
  const chunks = [];
  for await (const part of req) chunks.push(part);
  const result = await app(new Request('https://board.test'+req.url,{
    method:req.method, headers:req.headers, body:req.method==='POST' ? Buffer.concat(chunks):undefined,
  }));
  res.writeHead(result.status, Object.fromEntries(result.headers));
  res.end(Buffer.from(await result.arrayBuffer()));
});
await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
const base = 'http://127.0.0.1:'+server.address().port;
async function api(path,body) {
  const res = await fetch(base+'/api/'+path,{method:body?'POST':'GET',
    headers:{'X-Admin-Key':'ephemeral-test','content-type':'application/json'},
    body:body && JSON.stringify({updateProtocol:1,...body})});
  assert.ok(res.ok,path+' '+res.status);
  return res.json();
}
command('systemctl','stop',unit);
fs.writeFileSync('/etc/agy-family/machine.json',JSON.stringify({board:base,trust:base+'/trust.json',releases:base+'/'}));
const asMachine = ['-u','agy-family','--','flock','-n',priv+'/updater.lock',lib+'/node',lib+'/enroll.mjs'];
const request = JSON.parse(command('runuser',...asMachine,'challenge'));
const target = {machineId:request.machineId,epoch:request.epoch};
const ticket = await api('admin/pairing-tickets',request);
const redeem = spawn('runuser',[...asMachine,'redeem',ticket.controlFamilyId],{stdio:['pipe','ignore','inherit']});
redeem.stdin.end(JSON.stringify(ticket));
assert.equal(await new Promise(resolve => redeem.on('exit',resolve)),0);
const baseline = read(state+'/active.json').version;
const version = baseline+'-test.1';
const bad = baseline+'-test.2';
async function publish(v) {
  const eventId = randomHex();
  await api('admin/update-events',{eventId,targets:[target],payload:read(bundles+'/v'+v+'/event.json')});
  return eventId;
}
async function delivered(id,outcome) {
  await until(async () => (await api('admin/update-events/'+id)).deliveries[0].state === outcome,outcome);
}
const status = () => read(state+'/status.json').phase;
try {
  assert.equal(command('runuser','-u','nobody','--','/usr/bin/agy-family','--version'),baseline);
  assert.throws(() => command('runuser','-u','nobody','--','cat',priv+'/enrollment.json'));
  assert.throws(() => command('runuser','-u','nobody','--','dpkg','-i',process.argv[4]));
  assert.equal(command('loginctl','list-sessions','--no-legend'),'');
  console.log('PASS non-root launcher, credential permissions, installation privilege, no login');
  const invalid = await publish(version);
  corrupt = true;
  restart();
  await delivered(invalid,'failed');
  assert.equal(read(state+'/active.json').version,baseline);
  corrupt = false;
  const valid = await publish(version);
  offline = true;
  restart();
  await until(() => status()==='retry','offline');
  assert.equal(read(state+'/active.json').version,baseline);
  assert.throws(() => command('runuser','-u','agy-family','--','flock','-n',priv+'/updater.lock','true'));
  offline = false;
  // Simulate full disk on the actual private filesystem by mounting a small tmpfs over a saved copy.
  command('systemctl','stop',unit);
  command('cp','-a',priv,'/tmp/agy-private-before-full');
  command('mount','-t','tmpfs','-o','size=4M','tmpfs',priv);
  command('cp','-a','/tmp/agy-private-before-full/.',priv);
  command('chown','agy-family:agy-family',priv);
  assert.throws(() => command('dd','if=/dev/zero','of='+priv+'/full','bs=64K','status=none'));
  const beforeFull = read(state+'/status.json').startup;
  restart();
  await until(() => read(state+'/status.json').startup !== beforeFull && ['retry','rescue'].includes(status()),'disk full');
  assert.equal(read(state+'/active.json').version,baseline);
  command('systemctl','stop',unit);
  command('umount',priv);
  console.log('PASS corrupt artifact, offline, exclusive lock, disk full');
  const drop = '/run/systemd/system/'+unit+'.d';
  fs.mkdirSync(drop,{recursive:true});
  fs.copyFileSync(new URL('./crash.cjs',import.meta.url),'/run/agy-crash.cjs');
  fs.writeFileSync(drop+'/faults.conf','[Service]\nRestartSec=0.3\nEnvironment=NODE_OPTIONS=--require=/run/agy-crash.cjs\n');
  command('systemctl','daemon-reload');
  const faults = priv+'/faults';
  fs.mkdirSync(faults);
  command('chown','agy-family:agy-family',faults);
  for (const name of ['journal','download','verified','stage','switch-intent','switch','restart','health','commit','ack']) fs.writeFileSync(faults+'/'+name,'');
  restart();
  await delivered(valid,'healthy');
  await until(() => read(priv+'/outbox.json')===null && fs.readdirSync(faults).length===0,'replayed ACK');
  assert.equal(command('runuser','-u','nobody','--','/usr/bin/agy-family','--version'),version);
  assert.equal(read(state+'/previous.json').version,baseline);
  console.log('PASS 10 actual SIGKILL boundaries, signed switch, restarted health, replayed ACK');
  const broken = await publish(bad);
  restart();
  await delivered(broken,'failed');
  assert.equal(read(priv+'/healthy.json').version,version);
  assert.equal(read(state+'/active.json').version,version);
  console.log('PASS health timeout, rollback to last healthy release');
  // Once the candidate is active, damage the only permitted rollback target in this guest.
  const unrecoverable = await publish(bad);
  restart();
  await until(() => read(state+'/active.json').version === bad,'candidate switched');
  const entry = lib+'/versions/'+version+'/packages/cli/bin/agy-family.mjs';
  fs.renameSync(entry,entry+'.broken');
  await delivered(unrecoverable,'failed');
  await until(() => status()==='rescue','rollback failed');
  assert.equal(read(state+'/active.json').version,version);
  assert.equal(read(priv+'/journal.json').phase,'rescue');
  console.log('PASS failed rollback enters rescue without another fallback');
  // Restore the guest test fixture for an independent revocation case.
  command('systemctl','stop',unit);
  fs.renameSync(entry+'.broken',entry);
  fs.writeFileSync(priv+'/journal.json','null');
  await api('admin/machines/revoke',target);
  restart();
  await until(() => status()==='credential-revoked','credential revocation');
  command('systemctl','stop',unit);
  fs.writeFileSync(priv+'/journal.json','{');
  restart();
  await until(() => status()==='rescue','invalid journal');
  assert.equal(fs.readFileSync(priv+'/journal.json','utf8'),'{');
  console.log('PASS revoked enrollment, corrupt journal rescue');
} finally { server.closeAllConnections(); server.close(); }
