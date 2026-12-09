// Machine-private records and public launcher pointers share the same durable rename protocol.
import fs from 'node:fs';
import { dirname, join } from 'node:path';
import { isReleaseVersion } from './packages/core/src/release-version.mjs';

export const program = '/usr/lib/agy-family';
export const state = '/var/lib/agy-family';
export const config = '/etc/agy-family';
export const cli = 'packages/cli/bin/agy-family.mjs';
export const load = path => JSON.parse(fs.readFileSync(path));
export const syncDirectory = path => {
  const fd = fs.openSync(path, 'r');
  try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
};
export function save(path, value, mode = 0o600) {
  // All writers hold the updater lock or run during exclusive initial installation.
  const temp = path + '.tmp';
  fs.rmSync(temp, {force:true});
  try {
    const fd = fs.openSync(temp, 'wx', mode);
    try {
      fs.writeFileSync(fd, JSON.stringify(value) + '\n');
      fs.fchmodSync(fd, mode);
      fs.fsyncSync(fd);
    } finally { fs.closeSync(fd); }
    fs.renameSync(temp, path);
    syncDirectory(dirname(path));
  } finally { fs.rmSync(temp, {force:true}); }
}
export function installed(version) {
  if (!isReleaseVersion(version)) throw Error('invalid version');
  return join(program, 'versions', version);
}

export function endpoint(value) {
  const url = new URL(value);
  if (!(url.protocol === 'https:' || (url.protocol === 'http:' && url.hostname === '127.0.0.1')) ||
      url.username || url.password || url.search || url.hash) throw Error('invalid configured endpoint');
  return url;
}
