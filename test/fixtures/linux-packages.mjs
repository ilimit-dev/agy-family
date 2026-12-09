// Run from the repository root. Each test run generates an independent authority in memory.
import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
import {resolve, join} from 'node:path';
import {authority,envelope} from './test-release.mjs';
import {digest,canonical} from '../../packages/cli/src/trusted-release.mjs';
const out = resolve(process.argv[2]);
fs.mkdirSync(out);
const write = (path,content) => fs.writeFileSync(path,JSON.stringify(content));
const root = authority(), online = authority(), builder = authority();
const now = Date.now();
const current = envelope(root,'trust',{schemaVersion:1,issuedAt:now,expiresAt:now+86400000,trustEpoch:1,
  rootVersion:1,root:root.pub,keyVersion:1,key:online.pub,retiredKeys:[]});
write(join(out,'pins.json'),{root:root.pub,rootVersion:1,builder:builder.pub});
write(join(out,'trust.json'),{rotations:[],current});
const [pack] = JSON.parse(execFileSync('npm',['pack','--ignore-scripts','--json','--pack-destination',out]));
const scratch = join(out,'source');
fs.mkdirSync(scratch);
execFileSync('tar',['-xzf',join(out,pack.filename),'-C',scratch]);
const pkg = JSON.parse(fs.readFileSync('package.json'));
const rootPkg = join(scratch,'package');
const cli = join(rootPkg,'packages/cli/bin/agy-family.mjs');
const originalCli = fs.readFileSync(cli,'utf8');
for (const [i,suffix] of ['', '-test.1','-test.2'].entries()) {
  const v = pkg.version + suffix;
  const dir = join(out,'v' + v);
  fs.mkdirSync(dir);
  const artifact = join(dir,'artifact.tgz');
  if (!i) fs.copyFileSync(join(out,pack.filename),artifact);
  else {
    write(join(rootPkg,'package.json'),{...pkg,version:v});
    fs.writeFileSync(cli,originalCli.replace("const CLI_VERSION = '" + pkg.version + "';",
      (i === 2 ? 'await new Promise(resolve => setTimeout(resolve,60000));\n' : '') + "const CLI_VERSION = '" + v + "';"));
    const [candidate] = JSON.parse(execFileSync('npm',['pack','--ignore-scripts','--json','--pack-destination',dir],{cwd:rootPkg}));
    fs.renameSync(join(dir,candidate.filename),artifact);
  }
  const bytes = fs.readFileSync(artifact);
  const provenance = envelope(builder,'build',{schemaVersion:1,repository:'https://github.com/ilimit-dev/agy-family',
    packageName:pkg.name,version:v,engines:pkg.engines.node,tarballSha256:digest(bytes)});
  const manifest = envelope(online,'manifest',{...provenance.body,length:bytes.length,publishedAt:now,expiresAt:now+86400000,
    keyId:digest(Buffer.from(online.pub,'base64')),sequence:i+1,trustEpoch:1});
  const releaseDigest = digest(canonical(manifest.body));
  write(join(dir,'event.json'),{type:'client.update',targetVersion:v,releaseDigest,trustEpoch:1});
  const metadata = {manifest,provenance,channel:{current,rotations:[]}};
  write(join(dir,'release.json'),metadata);
  write(join(dir,'release-' + releaseDigest.slice(7) + '.json'),metadata);
}
fs.rmSync(scratch,{recursive:true});
fs.rmSync(join(out,pack.filename));
