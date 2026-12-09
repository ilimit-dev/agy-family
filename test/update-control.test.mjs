import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createApp } from '../packages/server-core/src/index.mjs';
import { randomHex, sha256Hex } from '../packages/server-core/src/crypto.mjs';
import { UPDATE_SCHEMA } from '../packages/server-core/src/update-schema.mjs';
import { createSqliteAdapter } from '../packages/server-node/src/db-sqlite.mjs';
import { createD1Adapter } from '../packages/worker/src/index.mjs';
import { TestReleaseVerifier } from '../packages/cli/src/trusted-release.mjs';
import { testRelease } from './fixtures/test-release.mjs';
import { createMockD1Binding } from './fixtures/d1.mjs';

test('runtime schema matches the numbered Worker migration', () => {
  const migration = ['0015_update_control', '0016_update_profiles'].map((name) =>
    readFileSync(new URL('../packages/worker/migrations/' + name + '.sql', import.meta.url), 'utf8')).join('');
  assert.equal(UPDATE_SCHEMA.join(';\n') + ';\n', migration);
});

const backends = ['SQLite', 'D1 adapter'];
if (process.env.MINIFLARE_MODULE) backends.push('workerd D1');

for (const backend of backends) {
  test(backend + ' simulated publication, enrollment and delivery contract', async (t) => {
    let db;
    let secondDb;
    if (backend === 'workerd D1') {
      const { Miniflare } = await import(process.env.MINIFLARE_MODULE);
      const mf = new Miniflare({ modules: true, script: 'export default {}', d1Databases: ['FIRST', 'SECOND'] });
      t.after(() => mf.dispose());
      db = createD1Adapter(await mf.getD1Database('FIRST'));
      secondDb = createD1Adapter(await mf.getD1Database('SECOND'));
    } else {
      const open = () => {
        const binding = backend === 'SQLite' ? createSqliteAdapter() : createMockD1Binding();
        t.after(() => binding.close());
        return backend === 'SQLite' ? binding : createD1Adapter(binding);
      };
      db = open();
      secondDb = open();
    }
    let now = Date.now();
    let app = createApp({ db, adminKey: 'test-key', nowFn: () => now });
    const admin = { 'X-Admin-Key': 'test-key' };
    const bearer = (v) => ({ Authorization: 'Bearer ' + v });
    async function call(path, body, headers, status = 200) {
      const res = await app(new Request('https://board.test' + path, {
        method: body === undefined ? 'GET' : 'POST', headers,
        body: body === undefined ? undefined : JSON.stringify({ updateProtocol: 1, ...body }),
      }));
      const data = await res.json();
      assert.equal(res.status, status, path + ' ' + (data.code || data.error || ''));
      return data;
    }
    const events = '/api/admin/update-events';
    const poll = '/api/client/update-events';
    const enroll = '/api/client/machines/enroll';
    const tickets = '/api/admin/pairing-tickets';
    const machineId = randomHex();
    const eventId = randomHex();
    const target = { machineId, epoch: 1 };
    const proof = randomHex(32);
    const challenge = await sha256Hex(proof);
    const signed = testRelease(Buffer.from('delivery fixture'), {
      name: 'agy-family', version: '1.2.3-rc.1+test', engines: {node: '>=22.13.0'},
    });
    const payload = signed.release.event;
    const otherMachine = { machineId: randomHex(), epoch: 1 };
    const input = { eventId, targets: [target, otherMachine], payload };
    await call(events, input, {}, 401);
    const webTicket = await call('/api/auth/ticket', {}, admin);
    const cookie = (await app(new Request(webTicket.enterUrl))).headers.get('Set-Cookie').split(';')[0];
    await call(events, input, { Cookie: cookie }, 403);
    await call(poll, undefined, {}, 401);
    for (const targetVersion of ['latest', '^1.2.3', '01.2.3', '1.2.3-01', '1.2']) {
      await call(events, { ...input, payload: { ...payload, targetVersion } }, admin, 400);
    }
    await call(events, { ...input, payload: { ...payload, url: 'invalid' } }, admin, 400);
    const future = { ...input, targets: [{ ...target, epoch: 2 }] };
    await call(events + '/preview', future, admin, 409);
    await call(events, future, admin, 409);
    await call(events + '/preview', input, admin);
    assert.equal((await db.get('SELECT count(*) AS n FROM update_events')).n, 0);
    await call(events, input, admin);
    await call(events, input, admin);
    await call(events, { ...input, targets: [{ ...target, machineId: randomHex() }] }, admin, 409);

    // Pair against a challenge shown by the intended machine, including expiry and family fencing.
    const issue = (epoch = 1) => call(tickets, { machineId, epoch, challenge }, admin, 201);
    const redeem = (ticket) => ({ ...target, proof, controlFamilyId: ticket.controlFamilyId, ticket: ticket.ticket });
    const expired = await issue();
    // This request starts one millisecond before expiry; finish its body at the deadline.
    now = expired.expiresAt - 1;
    const delayed = new ReadableStream({
      pull(controller) {
        now = expired.expiresAt;
        controller.enqueue(new TextEncoder().encode(JSON.stringify({ updateProtocol: 1, ...redeem(expired) })));
        controller.close();
      },
    }, { highWaterMark: 0 });
    assert.equal((await app(new Request('https://board.test' + enroll, { method: 'POST', body: delayed, duplex: 'half' }))).status, 403);
    await call(enroll, redeem(expired), {}, 403);
    const ticket = await issue();
    await call(enroll, { ...redeem(ticket), proof: randomHex(32) }, {}, 403);
    await call(enroll, { ...redeem(ticket), controlFamilyId: randomHex() }, {}, 403);
    const attempts = await Promise.all([0, 1].map(() => app(new Request('https://board.test' + enroll, {
      method: 'POST', body: JSON.stringify({ updateProtocol: 1, ...redeem(ticket) }),
    }))));
    assert.deepEqual(attempts.map((r) => r.status).sort(), [201, 403]);
    const pair = await attempts.find((r) => r.status === 201).json();
    await call(enroll, redeem(ticket), {}, 403);
    await call(tickets, { ...target, challenge }, admin, 409);
    const old = bearer(pair.credential);
    const next = await call('/api/client/machines/rotate-credential', {}, old);
    await call(poll, undefined, old, 401);
    const device = bearer(next.credential);
    // A member challenge and a live machine credential are both necessary to link a profile.
    const member = await call('/api/admin/members', { name: 'Profile owner' }, admin, 201);
    const stranger = await call('/api/admin/members', { name: 'Other profile' }, admin, 201);
    const memberAuth = bearer(member.token);
    const profile = { ...target, profileId: randomHex(), memberDeviceId: 'test_device' };
    const challengePath = '/api/client/profiles/challenge';
    const proofPath = '/api/client/machines/profile-proof';
    const associate = '/api/client/profiles/associate';
    await call(challengePath, profile, {}, 401);
    const association = await call(challengePath, profile, memberAuth, 201);
    const localChallenge = { challenge: association.challenge };
    await call(proofPath, localChallenge, memberAuth, 401);
    const peerTicket = await call(tickets, { ...otherMachine, challenge }, admin, 201);
    const peer = await call(enroll, { ...redeem(peerTicket), ...otherMachine }, {}, 201);
    await call(proofPath, localChallenge, bearer(peer.credential), 403);
    const { proof: machineProof } = await call(proofPath, localChallenge, device, 201);
    await call(proofPath, localChallenge, device, 403);
    await call(associate, { proof: machineProof }, bearer(stranger.token), 403);
    await call(associate, { proof: machineProof }, memberAuth);
    await call(associate, { proof: machineProof }, memberAuth, 403);
    const profileHistory = await call('/api/admin/machines/' + machineId, undefined, admin);
    assert.equal(profileHistory.profiles[0].member_id, member.member.id);
    assert.equal(profileHistory.profiles[0].profile_id, profile.profileId);
    assert.equal((await db.get('SELECT count(*) AS n FROM member_devices')).n, 0);
    const expiring = await call(challengePath, { ...profile, profileId: randomHex() }, memberAuth, 201);
    now = expiring.expiresAt;
    await call(proofPath, { challenge: expiring.challenge }, device, 403);
    await db.run("INSERT OR REPLACE INTO settings(key,value,updated_at) VALUES ('minClientVersion','99.0.0',?)", [now]);
    const [delivery] = (await call(poll, undefined, device)).deliveries;
    const { type, targetVersion, releaseDigest, trustEpoch } = delivery;
    assert.deepEqual({ type, targetVersion, releaseDigest, trustEpoch }, payload);
    assert.equal(delivery.eventId, eventId);
    const verifier = new TestReleaseVerifier(':memory:', {bootstrap: signed.bootstrap});
    t.after(() => verifier.close());
    verifier.refresh(signed.trust);
    assert.deepEqual(verifier.verifyRelease({...signed.release, event: delivery}), signed.release.artifact);

    const claim = poll + '/' + delivery.eventId + '/claim';
    const acks = poll + '/' + delivery.eventId + '/acks';
    const lease = { claimId: randomHex(), attempt: delivery.attempt };
    const ack = { ...lease, outcome: 'failed' };
    await call(acks, ack, device, 409);
    await Promise.all([call(claim, lease, device), call(claim, lease, device)]);
    await call(claim, { ...lease, claimId: randomHex() }, device, 409);
    const eventPath = events + '/' + eventId;
    await call(eventPath + '/pause', { revision: 1 }, admin);
    const receipt = await call(acks, ack, device);
    now++;
    assert.deepEqual(await call(acks, ack, device), receipt);
    await call(acks, { ...ack, outcome: 'healthy' }, device, 409);
    await call(eventPath + '/retry', { revision: 2 }, admin);
    await call(eventPath + '/retry', { revision: 2 }, admin, 409);
    await call(claim, lease, device, 409);
    const [retry] = (await call(poll, undefined, device)).deliveries;
    const second = { claimId: randomHex(), attempt: retry.attempt };
    assert.equal(second.attempt, delivery.attempt + 1);
    await call(claim, second, device);
    assert.deepEqual(await call(acks, ack, device), receipt);
    const [current] = (await call(poll, undefined, device)).deliveries;
    assert.deepEqual([current.attempt, current.state, current.claimId], [second.attempt, 'claimed', second.claimId]);
    await call(acks, { ...second, outcome: 'healthy' }, device);
    const state = await call(eventPath, undefined, admin);
    assert.equal(state.deliveries.find((d) => d.machine_id === machineId).state, 'healthy');
    assert.deepEqual(state.audit.map((a) => a.action), ['publish','claim','pause','ack-failed','retry','claim','ack-healthy']);

    // Cancel before ACK fences the claim. Conversely, an already committed healthy receipt survives cancel.
    await call(eventPath + '/cancel', { revision: 3 }, admin);
    assert.deepEqual((await call(eventPath, undefined, admin)).deliveries.map((d) => d.state).sort(), ['cancelled', 'healthy']);
    const other = randomHex();
    await call(events, { ...input, eventId: other }, admin);
    await call(poll + '/' + other + '/claim', lease, device);
    // Commit cancellation immediately after the reader obtains its event row.
    const read = db.get.bind(db);
    let interleaved = false;
    db.get = async (sql, params) => {
      const row = await read(sql, params);
      if (!interleaved && /FROM update_events(?: e)? WHERE (?:e\.)?event_id=/.test(sql)) {
        interleaved = true;
        await call(events + '/' + other + '/cancel', { revision: 1 }, admin);
      }
      return row;
    };
    const snapshot = await call(events + '/' + other, undefined, admin);
    db.get = read;
    assert.ok(interleaved);
    assert.equal(snapshot.event.state, 'active');
    assert.ok(snapshot.deliveries.every((d) => d.state !== 'cancelled'));
    assert.ok(snapshot.audit.every((a) => a.action !== 'cancel'));
    assert.equal((await call(events + '/' + other, undefined, admin)).event.state, 'cancelled');
    await call(poll + '/' + other + '/acks', ack, device, 409);
    const outstanding = await call(challengePath, { ...profile, profileId: randomHex() }, memberAuth, 201);
    const unconsumed = await call(proofPath, { challenge: outstanding.challenge }, device, 201);
    // Revoke as soon as the reader obtains the enrollment data. Both the old
    // multi-read path and a single SELECT pass this point before forming the HTTP response.
    let revokedDuringRead = false;
    const all = db.all.bind(db);
    function revokeAfterEnrollment(select) {
      return async (sql, params) => {
        const result = await select(sql, params);
        if (!revokedDuringRead && sql.includes('FROM machine_enrollments WHERE machine_id=? ORDER BY epoch')) {
          revokedDuringRead = true;
          await call('/api/admin/machines/revoke', target, admin);
        }
        return result;
      };
    }
    db.get = revokeAfterEnrollment(read);
    db.all = revokeAfterEnrollment(all);
    const before = await call('/api/admin/machines/' + machineId, undefined, admin);
    db.get = read;
    db.all = all;
    assert.ok(revokedDuringRead);
    assert.equal(before.enrollments[0].revoked_at, null);
    assert.ok(!before.audit.some((a) => a.action === 'revoke'));
    const after = await call('/api/admin/machines/' + machineId, undefined, admin);
    assert.ok(after.enrollments[0].revoked_at);
    assert.ok(after.audit.some((a) => a.action === 'revoke'));
    await call(associate, { proof: unconsumed.proof }, memberAuth, 403);
    await call(poll, undefined, device, 401);
    const renewal = await issue(2);
    const renewed = await call(enroll, { ...redeem(renewal), epoch: 2 }, {}, 201);
    assert.deepEqual((await call(poll, undefined, bearer(renewed.credential))).deliveries, []);
    const history = await call('/api/admin/machines/' + machineId, undefined, admin);
    assert.equal(history.enrollments.length, 2);
    assert.ok(history.audit.some((row) => row.action === 'rotate'));
    assert.ok(history.enrollments.every((row) => !('credential_hash' in row)));
    const source = app;
    app = createApp({ db: secondDb, adminKey: 'test-key', nowFn: () => now });
    await call(poll, undefined, bearer(renewed.credential), 401);
    app = source;
    await call(poll, undefined, bearer(renewed.credential));
    await call('/api/admin/machines/revoke', { machineId, epoch: 2 }, admin);
    await call(events, { ...input, eventId: randomHex() }, admin, 409);

    // The destination family must issue its own ticket and credential after the original revocation.
    app = createApp({ db: secondDb, adminKey: 'test-key', nowFn: () => now });
    await call(poll, undefined, bearer(renewed.credential), 401);
    const destination = await issue();
    assert.notEqual(destination.controlFamilyId, renewal.controlFamilyId);
    await call(enroll, { ...redeem(destination), controlFamilyId: renewal.controlFamilyId }, {}, 403);
    const rebound = await call(enroll, redeem(destination), {}, 201);
    assert.deepEqual((await call(poll, undefined, bearer(rebound.credential))).deliveries, []);
  });
}
