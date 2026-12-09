// Test authority only. Private KeyObjects never leave this process.
import { generateKeyPairSync, sign } from 'node:crypto';
import { canonical, digest } from '../../packages/cli/src/trusted-release.mjs';

export function authority() {
  const {publicKey, privateKey} = generateKeyPairSync('ed25519');
  return {
    pub: publicKey.export({format: 'der', type: 'spki'}).toString('base64'),
    sign(kind, body) {
      const data = Buffer.concat([Buffer.from('agy-family/v1/' + kind + '\n'), canonical(body)]);
      return sign(null, data, privateKey).toString('base64');
    },
  };
}
export const envelope = (signer, kind, body) => ({body, signature: signer.sign(kind, body)});

export function testRelease(bytes, pkg, repository = 'https://github.com/ilimit-dev/agy-family') {
  const root = authority(), online = authority(), builder = authority();
  const now = Date.now();
  const trust = envelope(root, 'trust', {
    schemaVersion: 1, issuedAt: now, expiresAt: now + 3600000, trustEpoch: 1,
    rootVersion: 1, root: root.pub, keyVersion: 1, key: online.pub, retiredKeys: [],
  });
  const provenance = envelope(builder, 'build', {
    schemaVersion: 1, repository, packageName: pkg.name, version: pkg.version,
    engines: pkg.engines.node, tarballSha256: digest(bytes),
  });
  const manifest = envelope(online, 'manifest', {
    ...provenance.body, length: bytes.length, publishedAt: now, expiresAt: now + 3600000,
    keyId: digest(Buffer.from(online.pub, 'base64')), sequence: 1, trustEpoch: 1,
  });
  const event = {type: 'client.update', targetVersion: pkg.version, releaseDigest: digest(canonical(manifest.body)), trustEpoch: 1};
  return {root, online, builder, trust, bootstrap: {root: root.pub, rootVersion: 1, builder: builder.pub},
    release: {artifact: bytes, event, manifest, provenance}};
}
