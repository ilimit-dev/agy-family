// Check a previously published immutable handoff before retrying publication.
import { readFileSync, statSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { MAX_ARTIFACT_BYTES, TestReleaseVerifier } from '../packages/cli/src/trusted-release.mjs';

export function verifyTestBundle(dir) {
  function read(name, limit) {
    const path = join(dir, name);
    if (statSync(path).size > limit) throw new Error('oversized bundle file: ' + name);
    return readFileSync(path);
  }
  const verifier = TestReleaseVerifier.bootstrapTestChannel(':memory:');
  try {
    const {trust, manifest, provenance} = JSON.parse(read('release.json', 64 * 1024));
    const event = JSON.parse(read('event.json', 1024));
    verifier.refresh(trust);
    verifier.verifyRelease({event, manifest, provenance, artifact:read('artifact.tgz', MAX_ARTIFACT_BYTES)});
  } finally { verifier.close(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) verifyTestBundle(process.argv[2]);
