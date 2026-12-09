// Reserve the channel-wide generation/sequence before exposing release metadata or publishing to npm.
// GitHub compares blob SHAs atomically; a failed writer must re-read state on the next run.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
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

// Both publication workflows hold the same repository-wide writer lock until external uploads finish.
export async function assertCurrentTrust(channel, endpoint, token) {
  const url = new URL('trust.json', endpoint);
  url.searchParams.set('ref', branch);
  const response = await fetch(url, {redirect:'error', cache:'no-store',
    headers:{Authorization:'Bearer ' + token, Accept:'application/vnd.github.raw+json'}});
  if (!response.ok) throw new Error('cannot establish current release trust: ' + response.status);
  const live = await response.json();
  const now = Date.now();
  if (!isDeepStrictEqual(channel,live) || !live.current.body.key ||
      now < live.current.body.issuedAt || now >= live.current.body.expiresAt) {
    throw new Error('release trust changed, paused or expired');
  }
  return digest(canonical(live.current.body));
}

const forkEndpoint = 'https://api.github.com/repos/ilimit-dev/agy-family/contents/release-watermark.json';
async function bundleMark(dir, endpoint, token) {
  const {channel, manifest} = JSON.parse(readFileSync(join(dir,'release.json')));
  const mark = {keyVersion:channel.current.body.keyVersion, trustEpoch:manifest.body.trustEpoch,
    sequence:manifest.body.sequence, releaseDigest:digest(canonical(manifest.body))};
  validate(mark);
  mark.trustDigest = await assertCurrentTrust(channel,endpoint,token);
  return mark;
}

async function readWatermark(endpoint, token, required) {
  const response = await fetch(endpoint + '?ref=' + branch, {headers:{Authorization:'Bearer ' + token},cache:'no-store',redirect:'error'});
  if (response.status === 404 && !required) return {};
  if (!response.ok) throw new Error('cannot establish latest release watermark: ' + response.status);
  const blob = await response.json();
  const last = JSON.parse(Buffer.from(blob.content,'base64'));
  validate(last);
  if (!/^[a-f0-9]{40}$/.test(blob.sha)) throw new Error('invalid watermark blob');
  return {last,sha:blob.sha};
}

// Called inside the shared writer lock immediately before each external publication.
export async function assertUploadAuthorized(dir, endpoint = forkEndpoint, token = process.env.GH_TOKEN) {
  const mark = await bundleMark(dir,endpoint,token);
  const {last} = await readWatermark(endpoint,token,true);
  if (!isDeepStrictEqual(last,mark)) throw new Error('release reservation superseded');
}

export async function reserveTestRelease(dir, endpoint, token, hasArchive) {
  const mark = await bundleMark(dir,endpoint,token);
  const {last,sha} = await readWatermark(endpoint,token,hasArchive);
  if (last) {
    if (mark.trustEpoch < last.trustEpoch || mark.keyVersion < last.keyVersion ||
        (mark.keyVersion === last.keyVersion && (mark.sequence < last.sequence ||
        (mark.sequence === last.sequence && mark.releaseDigest !== last.releaseDigest)))) {
      throw new Error('published release watermark rollback or conflict');
    }
  }

  // Even an identical retry uses CAS: a different writer may have advanced since our read.
  const write = await fetch(endpoint, {method:'PUT', headers:{Authorization:'Bearer ' + token,'Content-Type':'application/json'}, redirect:'error', body:JSON.stringify({
    branch, sha, message:'chore: 更新测试通道发行水位', content:Buffer.from(JSON.stringify(mark)).toString('base64'),
  })});
  if (!write.ok) throw new Error('release watermark reservation failed: ' + write.status);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv[3] === '--check-trust') await assertUploadAuthorized(process.argv[2]);
  else await reserveTestRelease(process.argv[2],forkEndpoint,process.env.GH_TOKEN,Boolean(process.argv[3]));
}
