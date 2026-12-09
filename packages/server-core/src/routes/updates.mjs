// Protocol v1 control records share the D1/SQLite adapter and never write member data.
import { randomToken, sha256Hex } from '../crypto.mjs';
import { adminJsonRes, extractBearer, readJsonBody } from '../http-utils.mjs';

const id = /^[a-f0-9]{32}$/;
const hash = /^[a-f0-9]{64}$/;
const semver = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+[0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*)?$/;
const matches = (value, re) => typeof value === 'string' && value.trim() === value && re.test(value);
const positive = (value) => Number.isSafeInteger(value) && value > 0;
const reply = (body, status = 200) => adminJsonRes({ updateProtocol: 1, ...body }, status);
const error = (code, status) => reply({ code }, status);
const invalid = () => error('INVALID_REQUEST', 400);
const conflict = () => error('STATE_CONFLICT', 409);
const stmt = (sql, ...params) => ({ sql, params });
const changed = (r) => Number(r.meta?.changes ?? r.changes) > 0;
const only = (obj, keys) => obj && typeof obj === 'object' && !Array.isArray(obj)
  && Object.keys(obj).every((key) => keys.includes(key));
const fields = (body, ...keys) => body?.updateProtocol === 1 && only(body, ['updateProtocol', ...keys]);

// Immediately follow a conditional write in the same transaction. Replays add no audit row.
function audit(action, now, eventId = null, machineId = null, epoch = null) {
  return stmt('INSERT INTO update_audit(action,at,event_id,machine_id,epoch) SELECT ?,?,?,?,? WHERE changes() > 0',
    action, now, eventId, machineId, epoch);
}

function eventInput(b) {
  if (!fields(b, 'eventId', 'targets', 'payload') || !matches(b.eventId, id)
      || !Array.isArray(b.targets) || !b.targets.length || b.targets.length > 64) return null;
  const p = b.payload;
  if (!only(p, ['type', 'targetVersion', 'releaseDigest', 'trustEpoch']) || p.type !== 'client.update'
      || !matches(p.targetVersion, semver) || p.targetVersion.length > 128
      || !matches(p.releaseDigest, /^sha256:[0-9a-f]{64}$/) || !positive(p.trustEpoch)) return null;
  if (!b.targets.every((t) => only(t, ['machineId', 'epoch']) && matches(t.machineId, id) && positive(t.epoch))) return null;
  const targets = b.targets.map(({ machineId, epoch }) => ({ machineId, epoch }))
    .sort((a, c) => a.machineId.localeCompare(c.machineId));
  if (new Set(targets.map((t) => t.machineId)).size !== targets.length) return null;
  return JSON.stringify(targets);
}

const validEpochs = `NOT EXISTS (
  SELECT 1 FROM json_each(?) t WHERE json_extract(t.value,'$.epoch') !=
    (SELECT coalesce(max(epoch + (revoked_at IS NOT NULL)),1) FROM machine_enrollments
     WHERE machine_id=json_extract(t.value,'$.machineId'))
)`;

async function publish(db, b, preview, now) {
  const targets = eventInput(b);
  if (!targets) return invalid();
  if (preview) {
    const row = await db.get(`SELECT ${validEpochs} AS valid`, [targets]);
    return row.valid ? reply({ targets: JSON.parse(targets), payload: b.payload }) : conflict();
  }
  const { targetVersion, releaseDigest, trustEpoch } = b.payload;
  // Freeze the roster and materialize its deliveries in one commit, including future enrollments.
  await db.batch([
    stmt(`INSERT INTO update_events(event_id,targets_json,target_version,release_digest,trust_epoch,state,created_at)
          SELECT ?,?,?,?,?,'active',? WHERE ${validEpochs} ON CONFLICT(event_id) DO NOTHING`,
    b.eventId, targets, targetVersion, releaseDigest, trustEpoch, now, targets),
    audit('publish', now, b.eventId),
    stmt(`INSERT OR IGNORE INTO update_deliveries(event_id,machine_id,epoch,state)
          SELECT event_id,json_extract(value,'$.machineId'),json_extract(value,'$.epoch'),'pending'
          FROM update_events,json_each(targets_json) WHERE event_id=? AND changes()>0`, b.eventId),
  ]);
  const row = await db.get('SELECT * FROM update_events WHERE event_id=?', [b.eventId]);
  if (!row || row.targets_json !== targets || row.target_version !== targetVersion
      || row.release_digest !== releaseDigest || row.trust_epoch !== trustEpoch) return conflict();
  return reply({ eventId: b.eventId, revision: row.revision, state: row.state });
}

async function changeEvent(db, action, eventId, b, now) {
  if (!fields(b, 'revision') || !positive(b.revision)) return invalid();
  const state = { pause: 'paused', cancel: 'cancelled', retry: 'active' }[action];
  const writes = [stmt(`UPDATE update_events SET state=?,revision=revision+1
    WHERE event_id=? AND revision=? AND state!='cancelled' AND (?!='pause' OR state='active')`,
  state, eventId, b.revision, action), audit(action, now, eventId)];
  if (action === 'cancel') writes.push(stmt(`UPDATE update_deliveries SET state='cancelled'
    WHERE event_id=? AND state IN ('pending','claimed') AND changes()>0`, eventId));
  if (action === 'retry') writes.push(stmt(`UPDATE update_deliveries SET state='pending',claim_id=NULL,attempt=attempt+1
    WHERE event_id=? AND state='failed' AND changes()>0 AND EXISTS (
      SELECT 1 FROM machine_enrollments m WHERE m.machine_id=update_deliveries.machine_id
      AND m.epoch=update_deliveries.epoch AND m.revoked_at IS NULL)`, eventId));
  const [r] = await db.batch(writes);
  return changed(r) ? reply({ state, revision: b.revision + 1 }) : conflict();
}

export async function handleUpdateAdmin({ request, path, db, now, initUpdateSchema }) {
  const machine = path.match(/^\/api\/admin\/machines\/([a-f0-9]{32})$/);
  if (request.method === 'GET' && machine) {
    await initUpdateSchema?.();
    // All three collections reflect one read snapshot, even if a revocation commits concurrently.
    const row = await db.get(`SELECT
      (SELECT json_group_array(json_object('epoch',epoch,'enrolled_at',enrolled_at,'revoked_at',revoked_at))
        FROM (SELECT * FROM machine_enrollments WHERE machine_id=? ORDER BY epoch)) AS enrollments,
      (SELECT json_group_array(json_object('epoch',epoch,'profile_id',profile_id,'member_id',member_id,
        'member_device_id',member_device_id,'associated_at',associated_at)) FROM
        (SELECT * FROM update_profile_proofs WHERE machine_id=? AND associated_at IS NOT NULL ORDER BY epoch,profile_id)) AS profiles,
      (SELECT json_group_array(json_object('id',id,'action',action,'event_id',event_id,'machine_id',machine_id,
        'epoch',epoch,'at',at)) FROM (SELECT * FROM update_audit WHERE machine_id=? ORDER BY id)) AS audit`,
    [machine[1], machine[1], machine[1]]);
    return reply({ machineId: machine[1], enrollments: JSON.parse(row.enrollments),
      profiles: JSON.parse(row.profiles), audit: JSON.parse(row.audit) });
  }
  const event = path.match(/^\/api\/admin\/update-events\/([a-f0-9]{32})(?:\/(pause|cancel|retry))?$/);
  if (request.method === 'GET' && event && !event[2]) {
    await initUpdateSchema?.();
    // One SELECT gives the event, deliveries and audit the same SQLite/D1 snapshot.
    const row = await db.get(`SELECT e.*,
      (SELECT json_group_array(json_object('event_id',event_id,'machine_id',machine_id,'epoch',epoch,
        'attempt',attempt,'state',state,'claim_id',claim_id)) FROM
        (SELECT * FROM update_deliveries WHERE event_id=e.event_id ORDER BY machine_id)) AS deliveries,
      (SELECT json_group_array(json_object('id',id,'action',action,'event_id',event_id,'machine_id',machine_id,
        'epoch',epoch,'at',at)) FROM
        (SELECT * FROM update_audit WHERE event_id=e.event_id ORDER BY id)) AS audit
      FROM update_events e WHERE event_id=?`, [event[1]]);
    if (!row) return error('UNKNOWN_EVENT', 404);
    const { deliveries, audit, ...eventRow } = row;
    return reply({ event: eventRow, deliveries: JSON.parse(deliveries), audit: JSON.parse(audit) });
  }
  if (request.method !== 'POST') return null;
  const base = '/api/admin/update-events';
  const tickets = path === '/api/admin/pairing-tickets';
  const revoke = path === '/api/admin/machines/revoke';
  if (!(tickets || revoke || event?.[2] || path === base || path === base + '/preview')) return null;
  const b = await readJsonBody(request, 16384);
  await initUpdateSchema?.();
  if (event) return changeEvent(db, event[2], event[1], b, now);
  if (!tickets && !revoke) return publish(db, b, path.endsWith('/preview'), now);
  if (!matches(b?.machineId, id) || !positive(b.epoch)) return invalid();
  if (revoke) {
    if (!fields(b, 'machineId', 'epoch')) return invalid();
    const [r] = await db.batch([
      stmt('UPDATE machine_enrollments SET credential_hash=NULL,revoked_at=? WHERE machine_id=? AND epoch=? AND revoked_at IS NULL',
        now, b.machineId, b.epoch), audit('revoke', now, null, b.machineId, b.epoch),
      stmt(`UPDATE update_deliveries SET state='cancelled' WHERE machine_id=? AND epoch=?
            AND state IN ('pending','claimed') AND changes()>0`, b.machineId, b.epoch),
    ]);
    return changed(r) ? reply({ revoked: true }) : conflict();
  }
  if (!fields(b, 'machineId', 'epoch', 'challenge') || !matches(b.challenge, hash)) return invalid();
  const ticket = randomToken('pair');
  const expiresAt = now + 300000;
  const [r] = await db.batch([
    stmt(`INSERT INTO pairing_tickets(ticket_hash,machine_id,epoch,challenge,expires_at)
          SELECT ?,?,?,?,? WHERE ?=(SELECT coalesce(max(epoch),0)+1 FROM machine_enrollments WHERE machine_id=?)
          AND NOT EXISTS(SELECT 1 FROM machine_enrollments WHERE machine_id=? AND revoked_at IS NULL)`,
    await sha256Hex(ticket), b.machineId, b.epoch, b.challenge, expiresAt, b.epoch, b.machineId, b.machineId),
    audit('issue-ticket', now, null, b.machineId, b.epoch),
  ]);
  if (!changed(r)) return conflict();
  const family = await db.get('SELECT family_id FROM update_family WHERE singleton=1');
  return reply({ controlFamilyId: family.family_id, ticket, expiresAt }, 201);
}

async function enroll(db, b, nowFn) {
  if (!fields(b, 'ticket', 'proof', 'controlFamilyId', 'machineId', 'epoch')
      || !matches(b.ticket, /^pair_[a-f0-9]{48}$/) || !matches(b.proof, hash)
      || !matches(b.machineId, id) || !matches(b.controlFamilyId, id) || !positive(b.epoch)) return invalid();
  const credential = randomToken('machine');
  const [ticketHash, challenge, credentialHash] = await Promise.all([b.ticket, b.proof, credential].map(sha256Hex));
  const now = nowFn();
  const [r] = await db.batch([
    stmt(`UPDATE pairing_tickets SET consumed_at=? WHERE ticket_hash=? AND machine_id=? AND epoch=?
      AND challenge=? AND consumed_at IS NULL AND expires_at>max(?,CAST(unixepoch('subsec')*1000 AS INTEGER)) AND ?=(SELECT family_id FROM update_family)
      AND epoch=(SELECT coalesce(max(epoch),0)+1 FROM machine_enrollments WHERE machine_id=?)
      AND NOT EXISTS(SELECT 1 FROM machine_enrollments WHERE machine_id=? AND revoked_at IS NULL)`,
    now, ticketHash, b.machineId, b.epoch, challenge, now, b.controlFamilyId, b.machineId, b.machineId),
    stmt(`INSERT INTO machine_enrollments(machine_id,epoch,credential_hash,enrolled_at)
      SELECT ?,?,?,? WHERE changes()>0`, b.machineId, b.epoch, credentialHash, now),
    audit('enroll', now, null, b.machineId, b.epoch),
  ]);
  return changed(r) ? reply({ credential, epoch: b.epoch }, 201) : error('PAIRING_DENIED', 403);
}

// Recheck the live credential in every state-changing statement to fence rotations/revocations
// committed after authentication. Enrollment epoch and attempt fence re-pairing and retry.
const live = 'EXISTS(SELECT 1 FROM machine_enrollments WHERE credential_hash=? AND revoked_at IS NULL)';
const deliveryKey = 'event_id=? AND machine_id=? AND epoch=? AND attempt=?';

async function claim(db, key, claimId, credential, now) {
  const [eventId, machineId, epoch] = key;
  const [r] = await db.batch([
    stmt(`UPDATE update_deliveries SET state='claimed',claim_id=? WHERE ${deliveryKey} AND state='pending'
          AND ${live} AND EXISTS(SELECT 1 FROM update_events WHERE event_id=? AND state='active')`,
    claimId, ...key, credential, eventId),
    audit('claim', now, eventId, machineId, epoch),
  ]);
  if (!changed(r)) {
    const same = await db.get(`SELECT 1 FROM update_deliveries WHERE ${deliveryKey}
      AND claim_id=? AND state='claimed' AND ${live}`, [...key, claimId, credential]);
    if (!same) return conflict();
  }
  return reply({ claimId, attempt: key[3] });
}

async function acknowledge(db, key, b, credential, now) {
  const [eventId, machineId, epoch] = key;
  // The terminal transition, immutable receipt and audit entry commit together.
  await db.batch([
    stmt(`UPDATE update_deliveries SET state=? WHERE ${deliveryKey} AND claim_id=? AND state='claimed' AND ${live}`,
      b.outcome, ...key, b.claimId, credential),
    stmt(`INSERT INTO update_acks(event_id,machine_id,epoch,attempt,claim_id,outcome,received_at)
          SELECT ?,?,?,?,?,?,? WHERE changes()>0`, ...key, b.claimId, b.outcome, now),
    audit('ack-' + b.outcome, now, eventId, machineId, epoch),
  ]);
  const receipt = await db.get(`SELECT received_at FROM update_acks WHERE ${deliveryKey}
    AND claim_id=? AND outcome=? AND ${live}`, [...key, b.claimId, b.outcome, credential]);
  return receipt ? reply({ outcome: b.outcome, receivedAt: receipt.received_at }) : conflict();
}

async function memberProfile({ request, path, db, nowFn, auth }) {
  const caller = await auth.resolveCallerAuth(request, nowFn());
  if (caller.rateLimited) return error('RATE_LIMITED', 429);
  if (caller.via !== 'member-token') return error('MEMBER_UNAUTHORIZED', 401);
  const b = await readJsonBody(request, 4096);
  const memberHash = await sha256Hex(extractBearer(request));
  const activeMember = 'EXISTS(SELECT 1 FROM members WHERE id=? AND token_hash=? AND active=1)';
  if (path.endsWith('/challenge')) {
    if (!fields(b, 'machineId', 'epoch', 'profileId', 'memberDeviceId') || !matches(b.machineId, id)
        || !positive(b.epoch) || !matches(b.profileId, id) || !matches(b.memberDeviceId, /^[a-zA-Z0-9_-]{1,32}$/)) return invalid();
    const challenge = randomToken('profile');
    const challengeHash = await sha256Hex(challenge);
    const now = nowFn();
    const expiresAt = now + 60000;
    const [, result] = await db.batch([
      stmt('DELETE FROM update_profile_proofs WHERE associated_at IS NULL AND expires_at<=?', now),
      stmt(`INSERT INTO update_profile_proofs(challenge_hash,machine_id,epoch,profile_id,member_id,member_device_id,expires_at)
        SELECT ?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM machine_enrollments WHERE machine_id=? AND epoch=?
        AND revoked_at IS NULL) AND ${activeMember}`, challengeHash, b.machineId, b.epoch, b.profileId, caller.memberId,
      b.memberDeviceId, expiresAt, b.machineId, b.epoch, caller.memberId, memberHash),
    ]);
    return changed(result) ? reply({ challenge, expiresAt }, 201) : conflict();
  }
  if (!fields(b, 'proof') || !matches(b.proof, /^assoc_[a-f0-9]{48}$/)) return invalid();
  const proofHash = await sha256Hex(b.proof);
  const now = nowFn();
  // Consume once, with the member and the enrollment still live. The associated row
  // remains the durable mapping for this epoch; a different member cannot overwrite it.
  const [result] = await db.batch([
    stmt(`UPDATE update_profile_proofs AS p SET associated_at=?
      WHERE proof_hash=? AND member_id=? AND associated_at IS NULL
      AND expires_at>max(?,CAST(unixepoch('subsec')*1000 AS INTEGER)) AND ${activeMember}
      AND EXISTS(SELECT 1 FROM machine_enrollments m WHERE m.machine_id=p.machine_id AND m.epoch=p.epoch AND m.revoked_at IS NULL)
      AND NOT EXISTS(SELECT 1 FROM update_profile_proofs a WHERE a.machine_id=p.machine_id AND a.epoch=p.epoch
        AND a.profile_id=p.profile_id AND a.associated_at IS NOT NULL)`, now, proofHash, caller.memberId, now, caller.memberId, memberHash),
    stmt(`INSERT INTO update_audit(action,at,machine_id,epoch)
      SELECT 'associate-profile',?,machine_id,epoch FROM update_profile_proofs WHERE proof_hash=? AND changes()>0`, now, proofHash),
  ]);
  return changed(result) ? reply({ associated: true }) : error('ASSOCIATION_DENIED', 403);
}

async function machineProfileProof(db, b, credential, nowFn) {
  if (!fields(b, 'challenge') || !matches(b.challenge, /^profile_[a-f0-9]{48}$/)) return invalid();
  const proof = randomToken('assoc');
  const [proofHash, challengeHash] = await Promise.all([proof, b.challenge].map(sha256Hex));
  const result = await db.run(`UPDATE update_profile_proofs AS p SET proof_hash=? WHERE challenge_hash=?
    AND associated_at IS NULL AND proof_hash IS NULL AND expires_at>max(?,CAST(unixepoch('subsec')*1000 AS INTEGER))
    AND EXISTS(SELECT 1 FROM machine_enrollments m WHERE m.machine_id=p.machine_id AND m.epoch=p.epoch
    AND m.credential_hash=? AND m.revoked_at IS NULL)`, [proofHash, challengeHash, nowFn(), credential]);
  return changed(result) ? reply({ proof }, 201) : error('ASSOCIATION_DENIED', 403);
}

export async function handleUpdateClient({ request, path, db, now, nowFn, auth, initUpdateSchema }) {
  if (request.method === 'POST' && ['/api/client/profiles/challenge', '/api/client/profiles/associate'].includes(path)) {
    await initUpdateSchema?.();
    return memberProfile({ request, path, db, nowFn, auth });
  }
  if (!path.startsWith('/api/client/machines/') && !path.startsWith('/api/client/update-events')) return null;
  if (request.method === 'POST' && path === '/api/client/machines/enroll') {
    await initUpdateSchema?.();
    return enroll(db, await readJsonBody(request, 4096), nowFn);
  }
  const token = extractBearer(request);
  const unauthorized = () => error('MACHINE_UNAUTHORIZED', 401);
  if (!matches(token, /^machine_[a-f0-9]{48}$/)) return unauthorized();
  await initUpdateSchema?.();
  const credential = await sha256Hex(token);
  const machine = await db.get('SELECT machine_id,epoch FROM machine_enrollments WHERE credential_hash=? AND revoked_at IS NULL', [credential]);
  if (!machine) return unauthorized();
  if (request.method === 'GET' && path === '/api/client/update-events') {
    const deliveries = await db.all(`SELECT d.event_id AS eventId,d.attempt,d.state,d.claim_id AS claimId,
      e.target_version AS targetVersion,e.release_digest AS releaseDigest,e.trust_epoch AS trustEpoch,'client.update' AS type
      FROM update_deliveries d JOIN update_events e USING(event_id)
      WHERE machine_id=? AND epoch=? AND (d.state='claimed' OR (d.state='pending' AND e.state='active')) AND ${live}
      ORDER BY e.created_at,d.event_id`, [machine.machine_id, machine.epoch, credential]);
    return reply({ deliveries });
  }
  if (request.method !== 'POST') return null;
  const b = await readJsonBody(request, 4096);
  if (path === '/api/client/machines/profile-proof') return machineProfileProof(db, b, credential, nowFn);
  if (path === '/api/client/machines/rotate-credential') {
    if (!fields(b)) return invalid();
    const next = randomToken('machine');
    const [r] = await db.batch([
      stmt('UPDATE machine_enrollments SET credential_hash=? WHERE credential_hash=? AND revoked_at IS NULL',
        await sha256Hex(next), credential),
      audit('rotate', now, null, machine.machine_id, machine.epoch),
    ]);
    return changed(r) ? reply({ credential: next }) : unauthorized();
  }
  const event = path.match(/^\/api\/client\/update-events\/([a-f0-9]{32})\/(claim|acks)$/);
  if (!event) return null;
  const ack = event[2] === 'acks';
  if (!fields(b, 'attempt', 'claimId', ...(ack ? ['outcome'] : []))
      || !positive(b.attempt) || !matches(b.claimId, id) || (ack && !['healthy', 'failed'].includes(b.outcome))) return invalid();
  const key = [event[1], machine.machine_id, machine.epoch, b.attempt];
  return ack ? acknowledge(db, key, b, credential, now) : claim(db, key, b.claimId, credential, now);
}
