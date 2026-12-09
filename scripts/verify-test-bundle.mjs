import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { MAX_ARTIFACT_BYTES, TestReleaseVerifier } from '../packages/cli/src/trusted-release.mjs';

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
