// Validate an offline-signed channel update against the published watermark before writing it.
// The workflow commits this exact file with GitHub's previous blob SHA as a concurrency guard.
import { readFileSync, writeFileSync, statSync } from 'node:fs';
import { TestReleaseVerifier } from '../packages/cli/src/trusted-release.mjs';

const [output, previous] = process.argv.slice(2);
const wire = process.env.AGY_TEST_TRUST_CHANNEL;
if (Buffer.byteLength(wire) > 65536 || (previous && statSync(previous).size > 65536)) throw new Error('oversized trust channel');
const candidate = JSON.parse(wire);
// A new device must be able to reconstruct the chain even if the previous channel had more history.
function validate(prior) {
  const verifier = TestReleaseVerifier.bootstrapTestChannel(':memory:');
  try { verifier.refreshChannel(candidate, prior); } finally { verifier.close(); }
}
validate();
if (previous) validate(JSON.parse(readFileSync(previous)));
writeFileSync(output, wire);
