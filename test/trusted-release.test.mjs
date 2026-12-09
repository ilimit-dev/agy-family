import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { TestReleaseVerifier, canonical, digest } from '../packages/cli/src/trusted-release.mjs';
import { authority, envelope, testRelease } from './fixtures/test-release.mjs';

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
  const body = {...f.trust.body, root:nextRoot.pub, rootVersion:2, key:nextKey.pub, keyVersion:2, trustEpoch:2};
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
  refresh({trustEpoch:3,keyVersion:3,key:''});
  assert.throws(() => f.v.verifyRelease(valid), /revoked/);
  assert.throws(() => refresh({trustEpoch:4,keyVersion:4}), /retired/);
  refresh({trustEpoch:4,keyVersion:4,key:authority().pub});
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

test('mock registry round-trip verifies the actual npm pack artifact', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-pack-'));
  t.after(() => rmSync(dir,{recursive:true, force:true}));
  const cwd = fileURLToPath(new URL('../', import.meta.url));
  const [pack] = JSON.parse(execFileSync('npm',['pack','--ignore-scripts','--json','--pack-destination',dir], {cwd}));
  const file = join(dir, pack.filename);
  // The mock builder attests the packed metadata, not the registry's description.
  const packedPkg = JSON.parse(execFileSync('tar',['-xOzf',file,'package/package.json']));
  const f = testRelease(readFileSync(file), packedPkg);
  const routes = new Map([['/trust',f.trust],['/manifest',f.release.manifest],['/provenance',f.release.provenance]]);
  const server = createServer((req,res) => {
    if (req.url === '/artifact') return res.end(f.release.artifact);
    if (routes.has(req.url)) return res.end(JSON.stringify(routes.get(req.url)));
    res.writeHead(404).end();
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const get = async path => {
    const res = await fetch('http://127.0.0.1:' + server.address().port + path, {redirect:'error'});
    assert.equal(res.status,200);
    return res;
  };
  const v = new TestReleaseVerifier(join(dir,'state.sqlite'),{bootstrap:f.bootstrap});
  t.after(() => v.close());
  v.refresh(await (await get('/trust')).json());
  const artifact = Buffer.from(await (await get('/artifact')).arrayBuffer());
  const verified = v.verifyRelease({event:f.release.event, artifact,
    manifest:await (await get('/manifest')).json(), provenance:await (await get('/provenance')).json()});
  assert.deepEqual(verified, readFileSync(file));
});
