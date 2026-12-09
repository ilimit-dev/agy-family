// Protocol v1 has flat signed records. All counters and times are positive safe integers.
import { createHash, createPublicKey, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { isReleaseVersion } from '../../core/src/release-version.mjs';

const repo = 'https://github.com/ilimit-dev/agy-family';
const day = 86_400_000;
export const MAX_ARTIFACT_BYTES = 16 * 1024 * 1024;
const positive = n => Number.isSafeInteger(n) && n > 0;
function check(ok, reason) {
  if (!ok) throw new Error(reason);
}
function fields(record, names) {
  const required = names.split(' ');
  check(record && typeof record === 'object' && !Array.isArray(record)
    && Object.keys(record).length === required.length
    && required.every(k => Object.hasOwn(record, k)), 'invalid schema');
}

// Fixed ASCII field names sort by code unit. The only list is the sorted retired signer IDs.
export function canonical(record) {
  const keys = Object.keys(record).sort();
  for (const key of keys) {
    const value = record[key];
    if (key === 'retiredKeys') {
      check(Array.isArray(value) && value.every((id, i) => typeof id === 'string'
        && /^sha256:[0-9a-f]{64}$/.test(id) && (i === 0 || value[i - 1] < id)), 'invalid retired keys');
    } else {
      check(typeof value === 'string' || positive(value) || (key === 'key' && value === null), 'invalid scalar');
    }
  }
  return Buffer.from(JSON.stringify(Object.fromEntries(keys.map(k => [k, record[k]]))));
}
export const digest = bytes => 'sha256:' + createHash('sha256').update(bytes).digest('hex');

function publicKey(encoded) {
  const der = Buffer.from(encoded, 'base64');
  const key = createPublicKey({key: der, format: 'der', type: 'spki'});
  check(key.asymmetricKeyType === 'ed25519' && key.export({format: 'der', type: 'spki'}).toString('base64') === encoded, 'invalid key');
  return key;
}
function signed(kind, body, signature, key) {
  const sig = Buffer.from(signature, 'base64');
  check(sig.length === 64 && sig.toString('base64') === signature
    && verify(null, Buffer.concat([Buffer.from('agy-family/v1/' + kind + '\n'), canonical(body)]), publicKey(key), sig), 'invalid ' + kind + ' signature');
}
function fresh(issued, expires, now, ttl) {
  check(positive(issued) && positive(expires) && issued <= now && now < expires && expires - issued <= ttl, 'stale or future metadata');
}
function compatible(version, range) {
  check(typeof range === 'string' && range.startsWith('>='), 'unsupported engines');
  const min = range.slice(2);
  for (const v of [min, version]) check(isReleaseVersion(v) && /^\d+\.\d+\.\d+$/.test(v), 'unsupported Node version');
  const a = version.split('.').map(BigInt), b = min.split('.').map(BigInt);
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return true;
}

// The caller supplies a protected database path. Bootstrap is explicit, test-only and one-time.
// Production provisioning and OS access controls belong to the machine updater.
export class TestReleaseVerifier {
  #db;
  #clock = () => Date.now();

  // A publisher can authenticate an old handoff at issue time, never authorize installation with it.
  static checkArchive(channel, release) {
    const issued = release.manifest.body.publishedAt;
    check(positive(issued) && issued <= Date.now(), 'invalid historical release time');
    const verifier = TestReleaseVerifier.bootstrapTestChannel(':memory:');
    try {
      verifier.#clock = () => issued;
      verifier.refreshChannel(channel);
      verifier.verifyRelease(release);
    } finally { verifier.close(); }
  }


  // Only the trusted baseline's adjacent pin file can initialize the test channel.
  static bootstrapTestChannel(path) {
    const bootstrap = JSON.parse(readFileSync(new URL('./test-release-pins.json', import.meta.url)));
    fields(bootstrap, 'root rootVersion builder');
    return new TestReleaseVerifier(path, {bootstrap});
  }

  constructor(path, {bootstrap} = {}) {
    this.#db = new DatabaseSync(path, {timeout: 5000, readOnly: false});
    try {
      if (bootstrap) {
        check(positive(bootstrap.rootVersion), 'invalid baseline generation');
        publicKey(bootstrap.root);
        publicKey(bootstrap.builder);
        check(bootstrap.root !== bootstrap.builder, 'roles must be distinct');
        this.#db.exec('BEGIN IMMEDIATE; CREATE TABLE trust_state (id INTEGER PRIMARY KEY CHECK(id=1), value TEXT NOT NULL); CREATE TABLE retired (key TEXT PRIMARY KEY)');
        this.#db.prepare('INSERT INTO trust_state VALUES (1,?)').run(JSON.stringify({
          root: bootstrap.root, builder: bootstrap.builder, rootVersion: bootstrap.rootVersion, trustEpoch: 0, keyVersion: 0, sequence: 0,
        }));
        this.#db.exec('COMMIT');
      }
      this.#db.prepare('SELECT value FROM trust_state WHERE id=1').get();
    } catch (err) { this.#db.close(); throw err; }
  }
  close() { this.#db.close(); }

  #update(action) {
    this.#db.exec('BEGIN IMMEDIATE');
    try {
      const state = JSON.parse(this.#db.prepare('SELECT value FROM trust_state WHERE id=1').get().value);
      const result = action(state, this.#clock());
      this.#db.prepare('UPDATE trust_state SET value=? WHERE id=1').run(JSON.stringify(state));
      this.#db.exec('COMMIT');
      return result;
    } catch (err) { this.#db.exec('ROLLBACK'); throw err; }
  }

  // Commit revocation even if the subsequent manifest or download is rejected.
  refresh(trust) {
    return this.refreshChannel({rotations: [], current: trust});
  }

  // Replay missing dual-signed transitions atomically. A stale terminal never becomes live.
  refreshChannel(channel, previous) {
    return this.#update((state, now) => {
      const apply = ({rotations, current}, historical) => {
        check(Array.isArray(rotations), 'invalid root history');
        let last = 0;
        for (const transition of rotations) {
          const generation = transition.body.rootVersion;
          check(positive(generation) && generation > last && generation <= current.body.rootVersion, 'root history order');
          last = generation;
          if (generation < state.rootVersion) continue;
          if (generation === state.rootVersion) {
            check(transition.body.root === state.root, 'root history conflict');
            continue;
          }
          check(transition.body.root !== state.root, 'root history transition');
          this.#applyTrust(state, transition, now, true);
        }
        this.#applyTrust(state, current, now, historical);
      };
      if (previous) apply(previous, true);
      apply(channel, false);
      return state.key !== null;
    });
  }

  #applyTrust(s, {body: t, signature, previousSignature}, now, historical) {
    fields(t, 'schemaVersion trustEpoch issuedAt expiresAt rootVersion root keyVersion key retiredKeys');
    check(t.schemaVersion === 1 && [t.trustEpoch,t.rootVersion,t.keyVersion].every(positive), 'invalid trust counters');
    // Historical certificates prove delegation only inside a transaction ending in fresh trust.
    check(t.issuedAt <= now, 'future trust');
    fresh(t.issuedAt, t.expiresAt, historical ? t.issuedAt : now, day);
    check(t.trustEpoch >= s.trustEpoch && t.rootVersion >= s.rootVersion && t.keyVersion >= s.keyVersion, 'trust rollback');
    const id = digest(canonical(t));
    if (t.trustEpoch === s.trustEpoch) check(id === s.trustDigest, 'trust epoch conflict');
    // Root transitions require both old and new signatures over the identical document.
    if (t.root !== s.root) {
      check(t.rootVersion === s.rootVersion + 1, 'root generation');
      signed('trust', t, previousSignature, s.root);
    } else check(t.rootVersion === s.rootVersion, 'root generation');
    signed('trust', t, signature, t.root);
    if (t.key !== null) publicKey(t.key);
    check(![t.root,s.builder].includes(t.key) && t.root !== s.builder, 'invalid signer role');
    if (s.keyVersion && t.key !== s.key) check(t.keyVersion > s.keyVersion, 'key generation');
    if (t.key && t.key === s.key) check(t.keyVersion === s.keyVersion, 'key generation');
    // Every root-signed snapshot carries all retired signer IDs, including keys this client missed.
    const retired = new Set(t.retiredKeys);
    check((s.retiredKeys ?? []).every(id => retired.has(id)), 'retired key set rollback');
    const keyId = key => digest(Buffer.from(key, 'base64'));
    if (s.key && s.key !== t.key) check(retired.has(keyId(s.key)), 'missing retired key');
    for (const key of [t.key, t.root].filter(Boolean)) check(!retired.has(keyId(key)), 'retired key');
    // Root-signed generations fence sequence numbers. Replaying this trust cannot reset twice.
    if (t.keyVersion > s.keyVersion) Object.assign(s, {sequence: 0, releaseDigest: null});
    for (const old of [s.root !== t.root && s.root, s.key !== t.key && s.key]) {
      if (old) this.#db.prepare('INSERT INTO retired VALUES (?)').run(old);
    }
    for (const key of [t.root,t.key].filter(Boolean)) check(!this.#db.prepare('SELECT key FROM retired WHERE key=?').get(key), 'retired key');
    Object.assign(s, t, {trustDigest: id});
  }

  // Supply the exact downloaded bytes; success authorizes only this returned copy.
  verifyRelease({event, manifest, provenance, artifact}) {
    check(artifact instanceof Uint8Array, 'expected artifact bytes');
    check(artifact.byteLength <= MAX_ARTIFACT_BYTES, 'artifact too large');
    const bytes = Buffer.from(artifact);
    return this.#update((s, now) => {
      fresh(s.issuedAt, s.expiresAt, now, day);
      check(s.key, 'signing revoked');
      const m = manifest.body;
      fields(m, 'schemaVersion packageName version tarballSha256 length engines publishedAt expiresAt sequence keyId trustEpoch repository');
      check(m.schemaVersion === 1 && isReleaseVersion(m.version) && positive(m.sequence) && positive(m.length), 'invalid manifest');
      check(m.length <= MAX_ARTIFACT_BYTES, 'artifact too large');
      check(m.keyId === digest(Buffer.from(s.key, 'base64')), 'unknown signing key');
      signed('manifest', m, manifest.signature, s.key);
      fresh(m.publishedAt, m.expiresAt, now, 7 * day);
      const id = digest(canonical(m));
      check(event.type === 'client.update' && event.targetVersion === m.version && event.releaseDigest === id
        && event.trustEpoch === m.trustEpoch && m.trustEpoch === s.trustEpoch, 'event mismatch');
      check(m.sequence > s.sequence || (m.sequence === s.sequence && id === s.releaseDigest), 'release rollback or conflict');
      check(m.packageName === 'agy-family' && m.repository === repo, 'unexpected package or repository');
      check(compatible(process.versions.node, m.engines), 'incompatible Node');
      check(bytes.length === m.length && digest(bytes) === m.tarballSha256, 'artifact integrity');

      // An independently pinned test builder binds the artifact to its source and package.
      const p = provenance.body;
      fields(p, 'schemaVersion repository packageName version engines tarballSha256');
      signed('build', p, provenance.signature, s.builder);
      for (const k of Object.keys(p)) check(p[k] === m[k], 'provenance mismatch');
      Object.assign(s, {sequence: m.sequence, releaseDigest: id});
      return bytes;
    });
  }
}

// Limit both declared and decoded bytes. Breaking stream iteration cancels the response.
async function download(url, limit) {
  const response = await fetch(url, {cache:'no-store', signal:AbortSignal.timeout(60000)});
  const length = response.headers.get('content-length');
  if (!response.ok || (length !== null && (!/^\d+$/.test(length) || Number(length) > limit))) {
    await response.body?.cancel();
    throw new Error('download refused: status or size limit');
  }
  const bytes = Buffer.allocUnsafe(limit);
  let total = 0;
  for await (const chunk of response.body) {
    check(chunk.length <= limit - total, 'download size limit exceeded');
    bytes.set(chunk, total);
    total += chunk.length;
  }
  return bytes.subarray(0, total);
}

// Poll this independent, fixed channel even when the control plane has no release event.
const forkTrustUrl = 'https://raw.githubusercontent.com/ilimit-dev/agy-family/test-channel-trust/trust.json';
export async function refreshTestTrust(verifier, trustUrl = forkTrustUrl) {
  return verifier.refreshChannel(JSON.parse(await download(trustUrl, 64 * 1024)));
}

export async function downloadTestRelease(verifier, base, event, trustUrl = forkTrustUrl) {
  check(await refreshTestTrust(verifier, trustUrl), 'signing revoked');
  check(typeof event.releaseDigest === 'string' && /^sha256:[a-f0-9]{64}$/.test(event.releaseDigest), 'invalid event digest');
  const name = 'release-' + event.releaseDigest.slice(7) + '.json';
  const {manifest, provenance} = JSON.parse(await download(new URL(name, base), 64 * 1024));
  const length = manifest.body.length;
  check(positive(length) && length <= MAX_ARTIFACT_BYTES, 'artifact too large or invalid length');
  const artifact = await download(new URL('artifact.tgz', base), length);
  return verifier.verifyRelease({event, manifest, provenance, artifact});
}
