import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import test from 'node:test';
import { answerProfileChallenge } from '../packages/cli/src/profile-association.mjs';
import { randomHex, randomToken, sha256Hex } from '../packages/server-core/src/crypto.mjs';
import { startNodeServer } from '../packages/server-node/src/server.mjs';

test('a member associates a profile over a private inherited IPC descriptor', async (t) => {
  const host = await startNodeServer({ port: 0, host: '127.0.0.1', dbPath: ':memory:' });
  t.after(() => host.close());
  const board = 'http://127.0.0.1:' + host.port;
  const response = await fetch(board + '/api/admin/members', {
    method: 'POST', headers: { 'X-Admin-Key': host.adminKey }, body: JSON.stringify({ name: 'Member' }),
  });
  assert.equal(response.status, 201);
  const member = await response.json();
  const machineId = randomHex();
  const credential = randomToken('machine');
  await host.db.run('INSERT INTO machine_enrollments(machine_id,epoch,credential_hash,enrolled_at) VALUES (?,1,?,?)',
    [machineId, await sha256Hex(credential), Date.now()]);

  // Give the user process only its own credential, and service the inherited pipe once.
  const profile = { board, memberToken: member.token, machineId, epoch: 1, profileId: randomHex(), memberDeviceId: 'user_device' };
  const child = fork(new URL('./fixtures/associate-profile.mjs', import.meta.url), [], {
    env: { TEST_PROFILE: JSON.stringify(profile) }, execArgv: [], stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
  });
  t.after(() => { if (child.exitCode === null) child.kill(); });
  const [exit] = await Promise.all([once(child, 'exit'), answerProfileChallenge(child, { board, credential })]);
  assert.equal(exit[0], 0);
  const mapping = await host.db.get('SELECT * FROM update_profile_proofs WHERE associated_at IS NOT NULL');
  assert.equal(mapping.member_id, member.member.id);
  assert.equal(mapping.machine_id, machineId);
  assert.equal(mapping.member_device_id, profile.memberDeviceId);
});

for (const board of ['https://board.test', 'https://board.test/', 'https://board.test/team', 'https://board.test/team/']) {
  test('member and machine Bearers stay under ' + board, async (t) => {
    const base = board.replace(/\/$/, '');
    const credential = randomToken('machine');
    const paths = [];
    t.mock.method(globalThis, 'fetch', async (url, options) => {
      paths.push(String(url));
      assert.equal(options.headers.Authorization, 'Bearer ' + credential);
      assert.equal(options.redirect, 'error');
      return Response.json({ proof: 'assoc_' + 'b'.repeat(48) });
    });
    const child = fork(new URL('./fixtures/associate-profile.mjs', import.meta.url), [], {
      env: { TEST_PROFILE: JSON.stringify({ board, memberToken: 'test-member' }), TEST_EXPECTED_BASE: base },
      execArgv: [], stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
    });
    t.after(() => { if (child.exitCode === null) child.kill(); });
    const [exit] = await Promise.all([once(child, 'exit'), answerProfileChallenge(child, { board, credential })]);
    assert.deepEqual(paths, [base + '/api/client/machines/profile-proof']);
    assert.equal(exit[0], 0);
  });
}
