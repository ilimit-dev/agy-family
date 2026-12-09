import { readTestBundle, verifyTestBundle } from './verify-test-bundle.mjs';

// Build one test-channel handoff. The workflow and local end-to-end test invoke this entry point.
import { execFileSync } from 'node:child_process';
import { createPrivateKey, createPublicKey, sign } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { canonical, digest, MAX_ARTIFACT_BYTES, TestReleaseVerifier } from '../packages/cli/src/trusted-release.mjs';

const output = process.argv[2];
const repository = 'https://github.com/ilimit-dev/agy-family';
if (process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_REPOSITORY !== 'ilimit-dev/agy-family') {
  throw new Error('unexpected release repository');
}
const der = key => createPublicKey(key).export({format:'der', type:'spki'});
function signingKey(value, pin) {
  const key = createPrivateKey({key: Buffer.from(value, 'base64'), format:'der', type:'pkcs8'});
  if (key.asymmetricKeyType !== 'ed25519' || der(key).toString('base64') !== pin) throw new Error('test signing pin mismatch');
  return key;
}
function envelope(kind, body, key) {
  const data = Buffer.concat([Buffer.from('agy-family/v1/' + kind + '\n'), canonical(body)]);
  return {body, signature: sign(null, data, key).toString('base64')};
}

// Provision these public pins independently in a clean checkout before packing.
const pins = JSON.parse(readFileSync('packages/cli/src/test-release-pins.json'));
const channel = JSON.parse(readFileSync(process.argv[3]));
const trust = channel.current;
const prior = process.argv[4] && readTestBundle(process.argv[4]);
const online = signingKey(process.env.AGY_TEST_SIGNER_PKCS8, trust.body.key);
const builder = !prior && signingKey(process.env.AGY_TEST_BUILDER_PKCS8, pins.builder);
delete process.env.AGY_TEST_SIGNER_PKCS8;
delete process.env.AGY_TEST_BUILDER_PKCS8;

// npm runs once; all later publication steps consume artifact.tgz.
mkdirSync(output);
const file = join(output, 'artifact.tgz');
if (prior) {
  // Authenticate the original exact bytes and provenance, even after expiry, only for re-signing.
  TestReleaseVerifier.checkArchive(prior.channel, prior);
  writeFileSync(file, prior.artifact);
} else {
  const [pack] = JSON.parse(execFileSync('npm', ['pack', '--ignore-scripts', '--json', '--pack-destination', output]));
  renameSync(join(output, pack.filename), file);
}
if (statSync(file).size > MAX_ARTIFACT_BYTES) throw new Error('artifact too large');
const pkg = JSON.parse(execFileSync('tar', ['-xOzf', file, 'package/package.json']));
if (pkg.version !== JSON.parse(readFileSync('package.json')).version) throw new Error('version mismatch on retry');
const bytes = readFileSync(file);
const now = Date.now();
const {trustEpoch, expiresAt} = trust.body;
const provenance = prior ? prior.provenance : envelope('build', {schemaVersion:1, repository, packageName:pkg.name, version:pkg.version,
  engines:pkg.engines.node, tarballSha256:digest(bytes)}, builder);
if (prior && prior.channel.current.body.keyVersion === trust.body.keyVersion && now < prior.manifest.body.sequence) {
  throw new Error('release sequence rollback on retry');
}
const manifest = envelope('manifest', {...provenance.body, length:bytes.length, publishedAt:now, expiresAt,
  keyId:digest(der(online)), sequence:now, trustEpoch}, online);
const event = {type:'client.update', targetVersion:pkg.version, releaseDigest:digest(canonical(manifest.body)), trustEpoch};

if (prior && prior.channel.current.body.keyVersion === trust.body.keyVersion
    && now === prior.manifest.body.sequence && event.releaseDigest !== prior.event.releaseDigest) {
  throw new Error('release sequence conflict on retry');
}

writeFileSync(join(output, 'release.json'), JSON.stringify({channel, manifest, provenance}));
writeFileSync(join(output, 'event.json'), JSON.stringify(event));
verifyTestBundle(output, prior?.channel);
// Publish immutable names so re-signing an existing version never replaces a client's metadata.
for (const name of ['release', 'event']) {
  copyFileSync(join(output, name + '.json'), join(output, name + '-' + event.releaseDigest.slice(7) + '.json'));
}
