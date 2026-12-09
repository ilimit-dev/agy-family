// systemd holds the exclusive flock across the lifetime of this process.
import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
import {randomBytes, randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {cli, config, endpoint, installed, load, program, save, state, syncDirectory} from './files.mjs';
import {digest, downloadTestRelease, refreshTestTrust, TestReleaseVerifier} from './packages/cli/src/trusted-release.mjs';

if (process.getuid() === 0) throw Error('use the dedicated service account');
const priv = state + '/private/';
const db = priv + 'trust.db';
const journal = priv + 'journal.json';
const outbox = priv + 'outbox.json';
const healthy = priv + 'healthy.json';
const active = state + '/active.json';
const startup = randomUUID();
const status = (phase, version = null) => save(state + '/status.json', {phase, version, startup}, 0o644);
const pointer = version => save(active, {version}, 0o644);
const fail = message => { throw Error(message); };
const hold = () => new Promise(() => setInterval(() => {}, 86400000));

function stage(version, bytes) {
  const dest = installed(version);
  const hash = digest(bytes);
  if (fs.existsSync(dest)) {
    if (load(dest + '/.artifact.json') !== hash) fail('version collision');
    return;
  }
  const temp = program + '/versions/.staging';
  fs.rmSync(temp, {recursive:true, force:true});
  fs.mkdirSync(temp, {mode:0o755});
  execFileSync('/usr/bin/python3', ['-I', program + '/unpack.py', temp], {input:bytes, timeout:60000});
  const pkg = load(temp + '/package.json');
  if (pkg.name !== 'agy-family' || pkg.version !== version || !fs.statSync(temp + '/' + cli).isFile()) fail('invalid package layout');
  save(temp + '/.artifact.json', hash);
  fs.renameSync(temp, dest);
  syncDirectory(program + '/versions');
}

function health(version) {
  // Probe the same fixed launcher users invoke, with a private empty home and no user tokens.
  const actual = execFileSync('/usr/bin/agy-family', ['--version'], {
    encoding:'utf8', timeout:10000, killSignal:'SIGKILL', env:{HOME:'/nonexistent', PATH:'/usr/bin:/bin'},
  }).trim();
  if (actual !== version || load(active).version !== version) fail('version health mismatch');
  for (const path of [journal,outbox]) save(path, load(path));
}

function initialize() {
  // Only the package's first install calls this. Never recreate lost trust watermarks on restart.
  const verifier = TestReleaseVerifier.bootstrapTestChannel(db);
  try {
    const base = program + '/baseline/';
    const {channel, manifest, provenance} = load(base + 'release.json');
    const event = load(base + 'event.json');
    verifier.refreshChannel(channel);
    stage(event.targetVersion, verifier.verifyRelease({event,manifest,provenance,artifact:fs.readFileSync(base + 'artifact.tgz')}));
    save(journal, null);
    save(outbox, null);
    save(state + '/previous.json', null);
    pointer(event.targetVersion);
    health(event.targetVersion);
    save(healthy, {version:event.targetVersion});
    status('healthy', event.targetVersion);
  } finally { verifier.close(); }
}

async function control(settings, path, body) {
  const enrollment = load(priv + 'enrollment.json');
  if (enrollment.board !== settings.board) fail('enrollment board mismatch');
  const {credential} = enrollment;
  const url = endpoint(settings.board.replace(/\/?$/, '/') + 'api/client/update-events' + path);
  const response = await fetch(url, {method:body ? 'POST':'GET', redirect:'error', signal:AbortSignal.timeout(30000),
    headers:{authorization:'Bearer ' + credential, 'content-type':'application/json'},
    body:body && JSON.stringify({updateProtocol:1,...body})});
  if (!response.ok) throw Object.assign(Error('control ' + response.status), {status:response.status});
  const data = await response.json();
  if (data.updateProtocol !== 1) fail('unexpected control protocol');
  return data;
}

function validEvent(e) {
  if (!e || !/^[a-f0-9]{32}$/.test(e.eventId) || !Number.isSafeInteger(e.attempt) || e.attempt < 1 ||
      !/^[a-f0-9]{32}$/.test(e.claimId) || e.type !== 'client.update' || !/^sha256:[a-f0-9]{64}$/.test(e.releaseDigest)
      || !Number.isSafeInteger(e.trustEpoch) || e.trustEpoch < 1) fail('invalid delivery');
  installed(e.targetVersion);
}
const claim = e => ({attempt:e.attempt,claimId:e.claimId});

function finish(j, outcome) {
  // Outbox first: a crash before journal clear repeats the identical terminal receipt.
  save(outbox, {eventId:j.event.eventId,...claim(j.event),outcome});
  save(journal, null);
}

function resumeHealth(j) {
  const rollback = j.phase === 'rollback';
  const version = rollback ? j.previous : j.event.targetVersion;
  // Record intent before changing the pointer. A different startup must witness health.
  if (!rollback && load(active).version !== version) {
    // Switch intent survived without the pointer. Recheck live trust and claim before activation.
    save(journal, {...j,phase:'download'});
    return 'continue';
  }
  if (load(active).version !== version || j.startup === startup) {
    pointer(version);
    return 'restart';
  }
  try { health(version); }
  catch {
    if (rollback) {
      save(journal, {...j,phase:'rescue'});
      return 'continue';
    }
    save(journal, {...j, phase:'rollback', startup});
    pointer(j.previous);
    return 'restart';
  }
  if (rollback) {
    finish(j,'failed');
    status('rolled-back', version);
    return;
  }
  // A crash while promoting health must resume the commit, never choose another rollback target.
  save(journal,{...j,phase:'commit'});
  return 'continue';
}

let bootChecked = false;
async function tick(verifier) {
  let j, receipt;
  try {
    j = load(journal);
    receipt = load(outbox);
    installed(load(healthy).version);
    installed(load(active).version);
    if (j !== null) {
      validEvent(j.event);
      installed(j.previous);
      if (!['claim','download','switch','rollback','commit','rescue'].includes(j.phase)) fail('invalid journal phase');
      if (j.previous !== load(healthy).version && !(j.phase === 'commit' && j.event.targetVersion === load(healthy).version)) fail('rollback record mismatch');
      if (['switch','rollback'].includes(j.phase) && typeof j.startup !== 'string') fail('missing startup');
    }
    if (receipt !== null && (!/^[a-f0-9]{32}$/.test(receipt.eventId) || !/^[a-f0-9]{32}$/.test(receipt.claimId) ||
        !Number.isSafeInteger(receipt.attempt) || receipt.attempt < 1 || !['failed','healthy'].includes(receipt.outcome))) fail('invalid outbox');
  } catch { return 'rescue'; }
  if (!j && load(active).version !== load(healthy).version) return 'rescue';
  if (j?.phase === 'commit') {
    if (load(active).version !== j.event.targetVersion) return 'rescue';
    save(state + '/previous.json', {version:j.previous});
    save(healthy, {version:j.event.targetVersion});
    finish(j,'healthy');
    status('healthy', j.event.targetVersion);
    return;
  }
  if (j?.phase === 'rescue') {
    // The journal is also the durable failed receipt until the board confirms it.
    status('rescue');
    if (!j.acknowledged) {
      await control(load(config + '/machine.json'), '/' + j.event.eventId + '/acks', {...claim(j.event),outcome:'failed'});
      save(journal,{...j,acknowledged:true});
    }
    return 'rescue';
  }
  if (receipt && j) {
    if (receipt.eventId !== j.event.eventId || receipt.claimId !== j.event.claimId || receipt.attempt !== j.event.attempt) return 'rescue';
    save(journal,null);
    j = null;
  }
  if (['switch','rollback'].includes(j?.phase)) return resumeHealth(j);
  if (!j && !bootChecked) {
    try { health(load(healthy).version); } catch { return 'rescue'; }
    bootChecked = true;
  }
  const settings = load(config + '/machine.json');
  if (!settings.board || !fs.existsSync(priv + 'enrollment.json')) { status('awaiting-enrollment',load(active).version); return; }
  if (receipt) {
    const {eventId,...body} = receipt;
    // PR1 keeps terminal receipts. Conflicts require operator reconciliation.
    await control(settings, '/' + eventId + '/acks', body);
    save(outbox,null);
  }
  const trust = endpoint(settings.trust).href;
  if (!await refreshTestTrust(verifier, trust)) fail('signing revoked');
  const {deliveries} = await control(settings, '');
  if (!Array.isArray(deliveries)) fail('invalid poll');
  if (!j) {
    if (!deliveries.length) { status('healthy',load(healthy).version); return; }
    const event = {...deliveries[0],claimId:deliveries[0].claimId ?? randomBytes(16).toString('hex')};
    validEvent(event);
    j = {phase:'claim',event,previous:load(healthy).version};
    save(journal,j);
  }
  const e = j.event;
  const current = deliveries.find(d => d.eventId === e.eventId && d.attempt === e.attempt);
  if (!current || (current.claimId && current.claimId !== e.claimId)) {
    save(journal,null);
    return;
  }
  if (j.phase === 'claim') {
    const confirmed = await control(settings, '/' + e.eventId + '/claim', claim(e));
    if (confirmed.attempt !== e.attempt || confirmed.claimId !== e.claimId) fail('claim mismatch');
    j = {...j,phase:'download'};
    save(journal,j);
  }
  const base = new URL('v' + e.targetVersion + '/', endpoint(settings.releases));
  let bytes;
  try {
    bytes = await downloadTestRelease(verifier, base, e, trust);
    stage(e.targetVersion, bytes);
  } catch (err) {
    // Network outages leave the claim retryable. Authentication/format failures are terminal.
    if ((err instanceof TypeError && err.cause) || ['TimeoutError','AbortError'].includes(err.name) || err.code === 'ENOSPC') throw err;
    finish(j,'failed');
    return;
  }
  save(journal,{...j,phase:'switch',startup});
  pointer(e.targetVersion);
  return 'restart';
}

async function run() {
  if (process.argv[2] === '--initialize') { initialize(); return; }
  const verifier = new TestReleaseVerifier(db);
  let backoff = 5000;
  for (;;) {
    try {
      const next = await tick(verifier);
      if (next === 'restart') break;
      if (next === 'continue') continue;
      if (next === 'rescue') { status('rescue'); await hold(); }
      backoff = 5000;
      if (load(outbox)) continue;
      await delay(180000 + Math.floor(Math.random()*15000));
    } catch (error) {
      status(error.status === 401 ? 'credential-revoked' : error.status === 409 ? 'receipt-conflict' : 'retry');
      if ([401,409].includes(error.status)) await hold();
      await delay(backoff);
      backoff = Math.min(backoff * 2,180000);
    }
  }
  verifier.close();
}
run().catch(() => { status('rescue'); process.exitCode = 1; });
