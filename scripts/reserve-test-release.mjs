// Reserve the channel-wide generation/sequence before exposing release metadata or publishing to npm.
// GitHub compares blob SHAs atomically; a failed writer must re-read state on the next run.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { canonical, digest } from '../packages/cli/src/trusted-release.mjs';

const branch = 'test-channel-trust';
const positive = n => Number.isSafeInteger(n) && n > 0;
function validate(mark) {
  if (!positive(mark.keyVersion) || !positive(mark.sequence) || !positive(mark.trustEpoch)
      || typeof mark.releaseDigest !== 'string' || !/^sha256:[0-9a-f]{64}$/.test(mark.releaseDigest)) {
    throw new Error('invalid release watermark');
  }
}

// The release workflow invokes this only after the bundle's signature and artifact checks succeed.
export async function reserveTestRelease(dir, endpoint, token, hasArchive) {
  const {channel, manifest} = JSON.parse(readFileSync(join(dir,'release.json')));
  const mark = {keyVersion:channel.current.body.keyVersion, trustEpoch:manifest.body.trustEpoch,
    sequence:manifest.body.sequence, releaseDigest:digest(canonical(manifest.body))};
  validate(mark);

  const headers = {Authorization:'Bearer ' + token, 'Content-Type':'application/json'};
  const read = await fetch(endpoint + '?ref=' + branch, {headers, redirect:'error'});
  let sha;
  if (read.ok) {
    const blob = await read.json();
    const last = JSON.parse(Buffer.from(blob.content,'base64'));
    validate(last);
    if (!/^[a-f0-9]{40}$/.test(blob.sha)) throw new Error('invalid watermark blob');
    sha = blob.sha;
    if (mark.trustEpoch < last.trustEpoch || mark.keyVersion < last.keyVersion ||
        (mark.keyVersion === last.keyVersion && (mark.sequence < last.sequence ||
        (mark.sequence === last.sequence && mark.releaseDigest !== last.releaseDigest)))) {
      throw new Error('published release watermark rollback or conflict');
    }
  } else if (read.status !== 404 || hasArchive) {
    throw new Error('cannot establish latest release watermark: ' + read.status);
  }

  // Even an identical retry uses CAS: a different writer may have advanced since our read.
  const write = await fetch(endpoint, {method:'PUT', headers, redirect:'error', body:JSON.stringify({
    branch, sha, message:'chore: 更新测试通道发行水位', content:Buffer.from(JSON.stringify(mark)).toString('base64'),
  })});
  if (!write.ok) throw new Error('release watermark reservation failed: ' + write.status);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const endpoint = 'https://api.github.com/repos/ilimit-dev/agy-family/contents/release-watermark.json';
  await reserveTestRelease(process.argv[2], endpoint, process.env.GH_TOKEN, Boolean(process.argv[3]));
}
