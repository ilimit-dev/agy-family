// GitHub release assets are immutable. Check every collision before uploading the first missing file.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { assertUploadAuthorized } from './reserve-test-release.mjs';
import { digest } from '../packages/cli/src/trusted-release.mjs';

export async function uploadMissingAssets(files, existing, authorize, upload) {
  const byName = new Map(existing.map(asset => [asset.name,asset]));
  const missing = [];
  for (const file of files) {
    const name = basename(file);
    const asset = byName.get(name);
    if (!asset) missing.push(file);
    else if (asset.state !== 'uploaded' || asset.digest !== digest(readFileSync(file))) {
      throw new Error('existing release asset conflicts: ' + name);
    }
  }
  for (const file of missing) {
    await authorize();
    await upload(file);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [tag, bundle, original = bundle] = process.argv.slice(2);
  const event = JSON.parse(readFileSync(join(bundle,'event.json')));
  const originalEvent = JSON.parse(readFileSync(join(original,'event.json')));
  const gh = (...args) => execFileSync('gh',args,{encoding:'utf8'});
  const id = gh('release','view',tag,'--repo','ilimit-dev/agy-family','--json','databaseId','--jq','.databaseId').trim();
  const pages = JSON.parse(gh('api','--paginate','--slurp',
    'repos/ilimit-dev/agy-family/releases/' + id + '/assets?per_page=100'));
  // Write the original tarball and manifest first. A later run can derive a missing event from them.
  const files = [join(original,'artifact.tgz'),join(original,'release.json'),join(original,'event.json')];
  function includeEvent(dir, ev) {
    for (const name of ['release','event']) files.push(join(dir,name + '-' + ev.releaseDigest.slice(7) + '.json'));
  }
  includeEvent(original,originalEvent);
  if (event.releaseDigest !== originalEvent.releaseDigest) includeEvent(bundle,event);
  await uploadMissingAssets(files,pages.flat(),() => assertUploadAuthorized(bundle),file => gh('release','upload',tag,file,'--repo','ilimit-dev/agy-family'));
}
