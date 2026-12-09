import { copyFileSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { canonical, digest, MAX_ARTIFACT_BYTES, TestReleaseVerifier } from '../packages/cli/src/trusted-release.mjs';

export function readTestBundle(dir) {
  function read(name, limit) {
    const path = join(dir, name);
    if (statSync(path).size > limit) throw new Error('oversized bundle file: ' + name);
    return readFileSync(path);
  }
  const {channel, manifest, provenance} = JSON.parse(read('release.json', 64 * 1024));
  const event = JSON.parse(read('event.json', 1024));
  return {channel, event, manifest, provenance, artifact:read('artifact.tgz', MAX_ARTIFACT_BYTES)};
}

export function verifyTestBundle(dir, previous) {
  const bundle = readTestBundle(dir);
  const verifier = TestReleaseVerifier.bootstrapTestChannel(':memory:');
  try {
    verifier.refreshChannel(bundle.channel, previous);
    verifier.verifyRelease(bundle);
  } finally { verifier.close(); }
}

// Reconstruct the original PR1 event if an initial asset upload stopped after release.json.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href && process.argv[2] === '--restore-event') {
  const dir = process.argv[3];
  const {manifest} = JSON.parse(readFileSync(join(dir,'release.json')));
  const event = {type:'client.update', targetVersion:manifest.body.version,
    releaseDigest:digest(canonical(manifest.body)), trustEpoch:manifest.body.trustEpoch};
  writeFileSync(join(dir,'event.json'),JSON.stringify(event));
  for (const name of ['event','release']) copyFileSync(join(dir,name + '.json'),join(dir,name + '-' + event.releaseDigest.slice(7) + '.json'));
}
