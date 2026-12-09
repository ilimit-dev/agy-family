import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { execFile, execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { generateKeyPairSync } from 'node:crypto';
import { TestReleaseVerifier, canonical, digest, downloadTestRelease, MAX_ARTIFACT_BYTES } from '../packages/cli/src/trusted-release.mjs';
import { uploadMissingAssets } from '../scripts/upload-test-assets.mjs';
import { assertUploadAuthorized, reserveTestRelease } from '../scripts/reserve-test-release.mjs';
import { authority, envelope, testRelease } from './fixtures/test-release.mjs';

const retiredId = key => digest(Buffer.from(key, 'base64'));
const pkg = {name: 'agy-family', version: '1.2.3-rc.1+build', engines: {node: '>=22.13.0'}};
function context(t) {
  const dir = mkdtempSync(join(tmpdir(), 'agy-release-'));
  t.after(() => rmSync(dir, {force: true, recursive: true}));
  const path = join(dir, 'trust.sqlite');
  const f = testRelease(Buffer.from('test artifact'), pkg);
  const v = new TestReleaseVerifier(path, {bootstrap: f.bootstrap});
  t.after(() => v.close());
  v.refresh(f.trust);
  return {...f, v, path};
}
function manifest(f, changes) {
  const body = {...f.release.manifest.body, ...changes};
  return {...f.release, manifest: envelope(f.online, 'manifest', body),
    event: {...f.release.event, releaseDigest: digest(canonical(body)), targetVersion: body.version, trustEpoch: body.trustEpoch}};
}

test('canonical bytes are stable across field ordering and escape JSON strings', () => {
  assert.equal(canonical({z:2,a:'a"b'}).toString(), '{"a":"a\\"b","z":2}');
  assert.throws(() => canonical({x:1.5}));
});

test('download, manifest, builder and event each constrain release acceptance', t => {
  const f = context(t);
  const verify = r => f.v.verifyRelease(r);
  assert.deepEqual(verify(f.release), f.release.artifact);
  // Ensure each signed mutation reaches its own validator, independently of sequence conflict.
  const altered = changes => manifest(f, {sequence: 2, ...changes});
  for (const [changes, error] of [
    [{tarballSha256: digest(Buffer.from('other'))}, /integrity/], [{length: 3}, /integrity/],
    [{version: '1.02.3'}, /manifest/], [{packageName:'other'}, /package/],
    [{repository:'https://example.org/other'}, /repository/], [{engines:'>=99.0.0'}, /incompatible/],
    [{keyId:'unknown'}, /unknown/], [{expiresAt:Date.now()-1}, /stale/],
  ]) assert.throws(() => verify(altered(changes)), error);
  assert.throws(() => verify({...f.release, artifact: Buffer.alloc(f.release.artifact.length)}), /integrity/);
  for (const changes of [{releaseDigest: digest(Buffer.alloc(0))}, {trustEpoch:2}, {targetVersion:'1.2.4'}]) {
    assert.throws(() => verify({...f.release, event:{...f.release.event,...changes}}), /event mismatch/);
  }
  const provenance = envelope(f.builder, 'build', {...f.release.provenance.body, repository:'wrong'});
  assert.throws(() => verify({...f.release, provenance}), /provenance/);
  assert.throws(() => verify({...f.release, provenance:envelope(f.online, 'build', provenance.body)}), /build signature/);
  assert.throws(() => verify({...f.release, manifest:envelope(f.root, 'manifest', f.release.manifest.body)}), /manifest signature/);
  verify(altered({}));
  assert.throws(() => verify(f.release), /release rollback/);
  assert.throws(() => verify(altered({publishedAt:f.release.manifest.body.publishedAt-1})), /release rollback/);
});

test('persist rotation and emergency revocation independently of artifact verification', t => {
  const f = context(t), nextRoot = authority(), nextKey = authority();
  const body = {...f.trust.body, root:nextRoot.pub, rootVersion:2, key:nextKey.pub, retiredKeys:[retiredId(f.online.pub)], keyVersion:2, trustEpoch:2};
  const rotated = envelope(nextRoot,'trust',body);
  assert.throws(() => f.v.refresh({...rotated, previousSignature:nextRoot.sign('trust',body)}), /trust signature/);
  f.v.refresh({...rotated, previousSignature:f.root.sign('trust',body)});
  const reopened = new TestReleaseVerifier(f.path);
  t.after(() => reopened.close());
  assert.throws(() => new TestReleaseVerifier(f.path,{bootstrap:f.bootstrap}));
  assert.throws(() => reopened.refresh(f.trust), /rollback/);
  assert.throws(() => reopened.verifyRelease(f.release), /unknown/);
  f.online = nextKey;
  const valid = manifest(f,{trustEpoch:2,keyId:digest(Buffer.from(nextKey.pub,'base64'))});
  reopened.verifyRelease(valid);
  const refresh = changes => reopened.refresh(envelope(nextRoot,'trust',{...body,...changes}));
  assert.throws(() => refresh({expiresAt:body.expiresAt+1}), /epoch conflict/);
  assert.throws(() => refresh({trustEpoch:3,keyVersion:1}), /rollback/);
  assert.throws(() => refresh({trustEpoch:3,rootVersion:1}), /rollback/);
  assert.throws(() => refresh({trustEpoch:3,keyVersion:3,key:f.online.pub}), /generation/);
  const rolledRoot = {...body, trustEpoch:3, rootVersion:3, root:f.root.pub};
  assert.throws(() => reopened.refresh({...envelope(f.root,'trust',rolledRoot),previousSignature:nextRoot.sign('trust',rolledRoot)}), /retired/);
  const retiredKeys = [...body.retiredKeys, retiredId(nextKey.pub)].sort();
  refresh({trustEpoch:3,keyVersion:3,key:null,retiredKeys});
  assert.throws(() => f.v.verifyRelease(valid), /revoked/);
  assert.throws(() => refresh({trustEpoch:4,keyVersion:4}), /retired/);
  refresh({trustEpoch:4,keyVersion:4,key:authority().pub,retiredKeys});
});

test('offline trust expires even when the downloaded manifest is still valid', t => {
  const f = context(t);
  const now = f.trust.body.expiresAt;
  t.mock.method(Date,'now',() => now);
  assert.throws(() => f.v.refresh(f.trust), /stale/);
  assert.throws(() => f.v.verifyRelease(manifest(f,{expiresAt:now+1000})), /stale/);
  const future = {...f.trust.body, trustEpoch:2, issuedAt:now+1, expiresAt:now+1000};
  assert.throws(() => f.v.refresh(envelope(f.root,'trust',future)), /future/);
});

test('offline root recovers exhausted sequence only by advancing the signing generation', t => {
  const f = context(t);
  f.v.verifyRelease(manifest(f, {sequence: Number.MAX_SAFE_INTEGER}));
  f.v.refresh(f.trust);
  assert.throws(() => f.v.verifyRelease(f.release), /release rollback/);
  const renewal = {...f.trust.body, trustEpoch: 2};
  f.v.refresh(envelope(f.root, 'trust', renewal));
  assert.throws(() => f.v.verifyRelease(manifest(f, {trustEpoch: 2})), /release rollback/);
  const retiredKeys = [retiredId(f.online.pub)];
  f.v.refresh(envelope(f.root, 'trust', {...renewal, retiredKeys, key:null, trustEpoch:3, keyVersion:2}));
  f.online = authority();
  const recovery = {...renewal, retiredKeys, key:f.online.pub, trustEpoch:4, keyVersion:3};
  f.v.refresh(envelope(f.root, 'trust', recovery));
  const keyId = digest(Buffer.from(f.online.pub, 'base64'));
  f.v.verifyRelease(manifest(f, {trustEpoch:4, keyId, sequence:2}));
  f.v.refresh(envelope(f.root, 'trust', recovery));
  assert.throws(() => f.v.verifyRelease(manifest(f, {trustEpoch:4, keyId, sequence:1})), /rollback/);
});

test('paused client accepts a later pause across missed signer generations and a root transition', t => {
  const f = context(t);
  const paused = {...f.trust.body, retiredKeys:[retiredId(f.online.pub)], key:null, keyVersion:2, trustEpoch:2};
  f.v.refresh(envelope(f.root,'trust',paused));
  const later = {...paused, keyVersion:4, trustEpoch:4};
  f.v.refresh(envelope(f.root,'trust',later));
  const nextRoot = authority();
  const rotated = {...later, keyVersion:6, trustEpoch:6, root:nextRoot.pub, rootVersion:2};
  f.v.refresh({...envelope(nextRoot,'trust',rotated), previousSignature:f.root.sign('trust', rotated)});
  assert.throws(() => f.v.verifyRelease(f.release), /revoked/);
  assert.throws(() => f.v.refresh(envelope(f.root,'trust',later)), /rollback/);
});

test('fixed Python cryptography Ed25519 vectors verify only under their original domain', t => {
  const f = JSON.parse(readFileSync(new URL('./fixtures/release-vector.json', import.meta.url)));
  t.mock.method(Date, 'now', () => f.now);
  const v = new TestReleaseVerifier(':memory:', {bootstrap:f.pins});
  t.after(() => v.close());
  v.refresh(f.trust);
  const artifact = Buffer.from(f.artifact,'base64');
  assert.deepEqual(v.verifyRelease({...f, artifact}), artifact);
  assert.throws(() => v.verifyRelease({...f, artifact, manifest:{...f.manifest, signature:f.invalidSignature}}), /manifest signature/);
  assert.throws(() => v.refresh(f.invalidEmptyKey));
  assert.equal(v.refresh(f.paused),false);
  assert.throws(() => v.verifyRelease({...f, artifact}), /revoked/);
});

test('real release publisher hands off the exact tarball to a separately pinned client', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-publish-'));
  t.after(() => rmSync(dir, {recursive:true, force:true}));
  const project = join(dir, 'project'), baseline = join(dir, 'baseline'), bundle = join(dir, 'bundle');
  const cwd = fileURLToPath(new URL('../', import.meta.url));
  function copy(source, target) {
    mkdirSync(dirname(target), {recursive:true});
    cpSync(source, target, {recursive:true});
  }
  // Stage the actual pack inputs in isolation so tests never modify the active checkout.
  const files = JSON.parse(readFileSync(join(cwd,'package.json'))).files;
  for (const file of [...files,'package.json','scripts/build-test-release.mjs','scripts/verify-test-bundle.mjs','scripts/publish-test-trust.mjs']) copy(join(cwd,file), join(project,file));
  const root = authority();
  const makeKey = () => {
    const {publicKey, privateKey} = generateKeyPairSync('ed25519');
    return {pin:publicKey.export({type:'spki',format:'der'}).toString('base64'),
      secret:privateKey.export({type:'pkcs8',format:'der'}).toString('base64')};
  };
  const builder = makeKey(), signer = makeKey();
  const pinsFile = 'packages/cli/src/test-release-pins.json';
  writeFileSync(join(project,pinsFile), JSON.stringify({root:root.pub, rootVersion:1, builder:builder.pin}));
  // Provision the client's trusted baseline BEFORE publishing. No verifier inputs come from its serving directory.
  const verifierFile = 'packages/cli/src/trusted-release.mjs';
  for (const file of [pinsFile, verifierFile,'packages/core/src/release-version.mjs']) copy(join(project,file), join(baseline,file));
  const client = await import(pathToFileURL(join(baseline,verifierFile)));
  const verifier = client.TestReleaseVerifier.bootstrapTestChannel(join(dir,'state.sqlite'));
  t.after(() => verifier.close());
  const now = Date.now();
  const trust = envelope(root, 'trust', {schemaVersion:1, issuedAt:now, expiresAt:now+3600000, trustEpoch:1,
    root:root.pub, rootVersion:1, key:signer.pin, retiredKeys:[], keyVersion:1});
  const trustPath = join(dir,'trust.json');
  const priorPath = join(dir,'previous.json');
  const rotations = [];
  const publishTrust = (current, previous, clock = now) => {
    const args = ['scripts/publish-test-trust.mjs', trustPath];
    if (previous) {
      copy(trustPath,priorPath);
      args.push(priorPath);
    }
    // The publisher needs only public pins and offline-signed documents.
    execFileSync(process.execPath, ['--import', clockModule(clock), ...args], {cwd:project, env:{
      PATH:process.env.PATH, AGY_TEST_TRUST_CHANNEL: JSON.stringify({rotations, current}),
    }});
  };
  const clockModule = time => 'data:text/javascript,Date.now%3D()%3D%3E' + time;
  const build = (output, clock, prior) => execFileSync(process.execPath,
    ['--import',clockModule(clock),'scripts/build-test-release.mjs',output,trustPath,...(prior ? [prior] : [])],
    {cwd:project, env:{...process.env, GITHUB_REPOSITORY:'ilimit-dev/agy-family',
      AGY_TEST_SIGNER_PKCS8:signer.secret, AGY_TEST_BUILDER_PKCS8:prior ? '' : builder.secret}});
  publishTrust(trust);
  build(bundle, now);
  // Recover the original event exactly as the workflow does after an interrupted first upload.
  const originalEventBytes = readFileSync(join(bundle,'event.json'));
  rmSync(join(bundle,'event.json'));
  execFileSync(process.execPath,['scripts/verify-test-bundle.mjs','--restore-event',bundle],{cwd:project});
  assert.deepEqual(readFileSync(join(bundle,'event.json')),originalEventBytes);
  const expected = readFileSync(join(bundle,'artifact.tgz'));
  const event = JSON.parse(readFileSync(join(bundle,'event.json')));
  let served = bundle, artifactRequests = 0, puts = 0;
  const server = createServer(async (req,res) => {
    if (req.method === 'PUT') {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const upload = JSON.parse(Buffer.concat(chunks));
      const attachment = Object.values(upload._attachments)[0];
      assert.deepEqual(Buffer.from(attachment.data,'base64'), expected);
      res.writeHead(++puts === 1 ? 500 : 201, {'content-type':'application/json'}).end('{}');
      return;
    }
    if (req.url === '/trust.json') return res.end(readFileSync(trustPath));
    if (req.url === '/artifact.tgz') artifactRequests++;
    if (req.url === '/artifact.tgz' || /^\/release-[a-f0-9]{64}\.json$/.test(req.url)) {
      return res.end(readFileSync(join(served,req.url)));
    }
    res.writeHead(404).end();
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const address = '127.0.0.1:' + server.address().port;
  const base = 'http://' + address + '/';
  const verify = ev => client.downloadTestRelease(verifier, base, ev, base + 'trust.json');
  assert.deepEqual(await verify(event), expected);
  const npmrc = join(dir,'.npmrc');
  writeFileSync(npmrc, '//' + address + '/:_authToken=local-fixture\n');
  const publishNpm = output => promisify(execFile)('npm',['publish',join(output,'artifact.tgz'),'--registry',base,
    '--userconfig',npmrc,'--fetch-retries=0','--ignore-scripts','--provenance=false'],{cwd:project});
  await assert.rejects(publishNpm(bundle), /500/);

  // An expired first release is authenticated only as evidence for the same-version retry.
  const later = trust.body.expiresAt + 1;
  t.mock.method(Date,'now',() => later);
  await assert.rejects(verify(event), /stale/);
  const nextRoot = authority();
  const step = envelope(nextRoot,'trust',{...trust.body,root:nextRoot.pub,rootVersion:2,trustEpoch:2});
  step.previousSignature = root.sign('trust',step.body);
  rotations.push(step);
  const renewal = envelope(nextRoot,'trust',{...step.body,issuedAt:later,expiresAt:later+3600000,trustEpoch:3});
  publishTrust(renewal,true,later);
  const retry = join(dir,'retry');
  build(retry,later,bundle);
  const renewedEvent = JSON.parse(readFileSync(join(retry,'event.json')));
  assert.equal(renewedEvent.targetVersion,event.targetVersion);
  assert.notEqual(renewedEvent.releaseDigest,event.releaseDigest);
  assert.deepEqual(readFileSync(join(retry,'artifact.tgz')),expected);
  served = retry;
  assert.deepEqual(await verify(renewedEvent),expected);
  // GitHub already has the complete immutable retry; npm must still be attempted.
  const asset = join(retry,'artifact.tgz');
  const present = [{name:'artifact.tgz',state:'uploaded',digest:digest(expected)}];
  await uploadMissingAssets([asset],present,() => assert.fail('no missing asset'),() => assert.fail('duplicate asset upload'));
  await publishNpm(retry);
  assert.equal(puts,2);

  // All builds reuse the immutable first archive. Reservation reads the latest channel mark each time.
  const watermark = await watermarkEndpoint(t,() => JSON.parse(readFileSync(trustPath)));
  const reserve = (output, retry) => reserveTestRelease(output,watermark.url,'fixture',retry);
  await assert.rejects(reserve(bundle,false), /trust changed/);
  await reserve(retry,false);
  await reserve(retry,true);
  const late = join(dir,'late'), middle = join(dir,'middle'), newest = join(dir,'newest');
  build(late,later+300,bundle);
  await reserve(late,true);
  build(middle,later+200,bundle);
  await assert.rejects(reserve(middle,true), /published release watermark rollback/);
  build(newest,later+301,bundle);
  await reserve(newest,true);
  assert.deepEqual(readFileSync(join(newest,'artifact.tgz')),expected);

  const thirdRoot = authority();
  const paused = envelope(thirdRoot,'trust',{...renewal.body,root:thirdRoot.pub,rootVersion:3,retiredKeys:[retiredId(signer.pin)],key:null,keyVersion:2,trustEpoch:4});
  paused.previousSignature = nextRoot.sign('trust',paused.body);
  rotations.push(paused);
  publishTrust(paused,true,later);
  const count = artifactRequests;
  await assert.rejects(verify(renewedEvent), /revoked/);
  assert.equal(artifactRequests,count);
  assert.equal(await client.refreshTestTrust(verifier,base + 'trust.json'),false);
  assert.throws(() => verifier.refresh(renewal), /rollback/);


});

test('independent trust publishers retain retired signers across ordinary key changes and pauses', t => {
  const dir = mkdtempSync(join(tmpdir(),'agy-key-history-'));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const root = authority(), a = authority(), b = authority();
  const pins = {root:root.pub,rootVersion:1,builder:authority().pub};
  const files = ['scripts/publish-test-trust.mjs','packages/cli/src/trusted-release.mjs','packages/core/src/release-version.mjs'];
  for (const name of files) {
    mkdirSync(dirname(join(dir,name)),{recursive:true});
    cpSync(new URL('../' + name,import.meta.url),join(dir,name));
  }
  writeFileSync(join(dir,'packages/cli/src/test-release-pins.json'), JSON.stringify(pins));
  const now = Date.now();
  const doc = (epoch,key,retiredKeys) => ({rotations:[],current:envelope(root,'trust',{
    schemaVersion:1,root:root.pub,rootVersion:1,key,retiredKeys,keyVersion:epoch,trustEpoch:epoch,
    issuedAt:now,expiresAt:now+3600000,
  })});
  for (const pauseFirst of [false,true]) {
    const file = join(dir,'channel-' + pauseFirst);
    const publish = (channel, prior) => execFileSync(process.execPath,
      ['scripts/publish-test-trust.mjs',file,...(prior ? [file] : [])],{cwd:dir,stdio:'pipe',
        env:{PATH:process.env.PATH,AGY_TEST_TRUST_CHANNEL:JSON.stringify(channel)}});
    const old = new TestReleaseVerifier(':memory:',{bootstrap:pins});
    const cold = new TestReleaseVerifier(':memory:',{bootstrap:pins});
    t.after(() => {old.close();cold.close();});
    const initial = doc(1,a.pub,[]);
    publish(initial,false);
    old.refreshChannel(initial);
    const retired = [retiredId(a.pub)];
    if (pauseFirst) publish(doc(2,null,retired),true);
    const valid = doc(3,b.pub,retired);
    publish(valid,true);
    old.refreshChannel(valid);

    // With or without a fresh DB, A cannot be active while listed as permanently retired.
    const both = [...retired,retiredId(b.pub)].sort();
    const bad = doc(4,a.pub,both);
    assert.throws(() => publish(bad,true), /retired key/);
    for (const verifier of [old,cold]) assert.throws(() => verifier.refreshChannel(bad), /retired key/);
    // A correctly root-signed attempt to erase A is also rejected by the next publisher process.
    assert.throws(() => publish(doc(4,a.pub,[retiredId(b.pub)]),true), /retired key set rollback/);
    assert.deepEqual(JSON.parse(readFileSync(file)),valid);
    const renewed = {rotations:[],current:envelope(root,'trust',{...valid.current.body,trustEpoch:5})};
    publish(renewed,true);
    for (const verifier of [old,cold]) assert.equal(verifier.refreshChannel(renewed),true);
  }
});

test('download caps declared lengths before reading, and cancels chunked overflow', async t => {
  const f = context(t);
  let length = MAX_ARTIFACT_BYTES + 1, requests = 0, cancelled = false;
  let header;
  t.mock.method(globalThis, 'fetch', async url => {
    if (String(url).endsWith('/trust.json')) return Response.json({rotations:[],current:f.trust});
    if (url.pathname?.startsWith('/release-')) return Response.json({trust:f.trust, provenance:f.release.provenance,
      manifest:manifest(f,{length}).manifest});
    requests++;
    const body = new ReadableStream({
      pull(controller) { controller.enqueue(new Uint8Array(8)); },
      cancel() { cancelled = true; },
    });
    return new Response(body, {headers:header});
  });
  const run = () => downloadTestRelease(f.v, 'https://registry.test/', f.release.event);
  await assert.rejects(run(), /artifact too large/);
  assert.equal(requests,0);
  length = 12;
  header = {'Content-Length': '13'};
  await assert.rejects(run(), /size limit/);
  assert.equal(cancelled,true);
  cancelled = false;
  header = {};
  await assert.rejects(run(), /size limit/);
  assert.equal(cancelled,true);
});

test('fresh and replacement baselines follow repeated rotations through expired dual-signed history', t => {
  const f = context(t), second = authority(), third = authority();
  const rotate = (oldRoot,newRoot,body) => ({
    ...envelope(newRoot,'trust',body), previousSignature:oldRoot.sign('trust',body),
  });
  const step2 = rotate(f.root,second,{...f.trust.body,root:second.pub,rootVersion:2,trustEpoch:2});
  f.v.refreshChannel({rotations:[step2],current:step2});
  const later = step2.body.expiresAt + 1;
  t.mock.method(Date,'now',() => later);
  const renewal = envelope(second,'trust',{...step2.body, trustEpoch:3, issuedAt:later,expiresAt:later+3600000});
  const fresh = new TestReleaseVerifier(':memory:', {bootstrap:f.bootstrap});
  const replacement = new TestReleaseVerifier(':memory:', {bootstrap:{...f.bootstrap,root:second.pub,rootVersion:2}});
  t.after(() => { fresh.close(); replacement.close(); });
  const invalid = {...step2,previousSignature:step2.signature};
  assert.throws(() => fresh.refreshChannel({rotations:[invalid],current:renewal}), /signature/);
  assert.throws(() => fresh.refreshChannel({rotations:[],current:renewal}));
  fresh.refreshChannel({rotations:[step2],current:renewal});
  replacement.refreshChannel({rotations:[],current:renewal});
  const step3 = rotate(second,third,{...renewal.body,root:third.pub,rootVersion:3,trustEpoch:4});
  const current = envelope(third,'trust',{...step3.body,trustEpoch:5});
  for (const verifier of [fresh,replacement,f.v]) {
    verifier.refreshChannel({rotations:[step2,step3],current});
    assert.throws(() => verifier.refreshChannel({rotations:[step2],current:renewal}), /rollback/);
    assert.throws(() => verifier.refreshChannel({rotations:[step3,step2],current}), /order/);
  }
});

async function watermarkEndpoint(t, trust) {
  // Model the Contents API's conditional create/update. Delay two reads to force a real CAS race.
  let blob, rendezvous, racing = false;
  const server = createServer(async (req,res) => {
    if (req.url.startsWith('/trust.json?')) return res.end(JSON.stringify(trust()));
    if (req.method === 'GET') {
      const snapshot = blob;
      if (racing) {
        if (rendezvous) rendezvous();
        else await new Promise(resolve => { rendezvous = resolve; });
      }
      res.writeHead(snapshot ? 200 : 404).end(JSON.stringify(snapshot));
      return;
    }
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks));
    if (body.sha !== blob?.sha) return res.writeHead(409).end();
    blob = {content:body.content, sha:digest(Buffer.from(body.content)).slice(7,47)};
    res.writeHead(200).end('{}');
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const url = 'http://127.0.0.1:' + server.address().port + '/release-watermark.json';
  return {url, race() { racing = true; }};
}

test('release reservations fence a third clock between earlier retries and a concurrent writer', async t => {
  const f = context(t);
  const dir = mkdtempSync(join(tmpdir(), 'agy-watermark-'));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const endpoint = await watermarkEndpoint(t,() => ({current:f.trust}));
  async function run(sequence, hasArchive = true, changes = {}) {
    const release = manifest(f,{sequence,...changes});
    writeFileSync(join(dir,'release.json'), JSON.stringify({channel:{current:f.trust},manifest:release.manifest}));
    return reserveTestRelease(dir,endpoint.url,'fixture',hasArchive);
  }
  await assert.rejects(run(100), /cannot establish latest/);
  await run(100,false);
  await run(300);
  await assert.rejects(run(200), /watermark rollback/);
  await run(300); // exact idempotent retry
  await assert.rejects(run(300,true,{publishedAt:f.release.manifest.body.publishedAt-1}), /conflict/);
  await run(301);
  endpoint.race();
  const results = await Promise.allSettled([run(302),run(303)]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length,1);
  assert.match(results.find(r => r.status === 'rejected').reason.message,/409/);
});

test('a completed revocation fences both a stale build and an already reserved upload', async t => {
  const f = context(t);
  const dir = mkdtempSync(join(tmpdir(),'agy-upload-'));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const source = {rotations:[], current:f.trust};
  let live = source, uploads = 0;
  const api = await watermarkEndpoint(t,() => live);
  const file = join(dir,'release.json');
  writeFileSync(file,JSON.stringify({channel:source,manifest:f.release.manifest}));
  const reserve = () => reserveTestRelease(dir,api.url,'fixture',false);
  const upload = () => uploadMissingAssets([file],[],() => assertUploadAuthorized(dir,api.url,'fixture'),() => uploads++);
  await reserve();
  await upload();
  assert.equal(uploads,1);
  await reserve();
  live = {rotations:[], current:envelope(f.root,'trust',{...f.trust.body,key:null,keyVersion:2,trustEpoch:2,
    retiredKeys:[retiredId(f.online.pub)]})};
  await assert.rejects(upload(), /trust changed/);
  await assert.rejects(reserve().then(upload), /trust changed/);
  assert.equal(uploads,1);
});

test('asset reconciliation validates all collisions first and uploads only missing files', async t => {
  const dir = mkdtempSync(join(tmpdir(),'agy-assets-'));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const files = ['artifact.tgz','release.json','event.json'].map(name => join(dir,name));
  const assets = files.map(file => {
    writeFileSync(file,file);
    return {name:basename(file),digest:digest(readFileSync(file)),state:'uploaded'};
  });
  const uploaded = [];
  const run = existing => uploadMissingAssets(files,existing,() => {},file => uploaded.push(file));
  await run(assets);
  assert.deepEqual(uploaded,[]);
  await assert.rejects(run([{...assets[2],digest:assets[1].digest}]), /conflicts/);
  assert.deepEqual(uploaded,[]);
  await run([assets[1]]);
  assert.deepEqual(uploaded,[files[0],files[2]]);
});
