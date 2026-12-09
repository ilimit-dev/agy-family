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

async function publish(db, b, preview, now) {
  const targets = eventInput(b);
  if (!targets) return invalid();
  if (preview) return reply({ targets: JSON.parse(targets), payload: b.payload });
  const { targetVersion, releaseDigest, trustEpoch } = b.payload;
  // Freeze the roster and materialize its deliveries in one commit, including future enrollments.
  await db.batch([
    stmt(`INSERT INTO update_events(event_id,targets_json,target_version,release_digest,trust_epoch,state,created_at)
          SELECT ?,?,?,?,?,'active',? WHERE NOT EXISTS (
            SELECT 1 FROM json_each(?) t WHERE json_extract(t.value,'$.epoch') !=
              (SELECT coalesce(max(epoch + (revoked_at IS NOT NULL)),1) FROM machine_enrollments
               WHERE machine_id=json_extract(t.value,'$.machineId'))
          ) ON CONFLICT(event_id) DO NOTHING`,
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

export async function handleUpdateAdmin({ request, path, db, now }) {
  const machine = path.match(/^\/api\/admin\/machines\/([a-f0-9]{32})$/);
  if (request.method === 'GET' && machine) {
    const enrollments = await db.all('SELECT epoch,enrolled_at,revoked_at FROM machine_enrollments WHERE machine_id=? ORDER BY epoch', [machine[1]]);
    const history = await db.all('SELECT * FROM update_audit WHERE machine_id=? ORDER BY id', [machine[1]]);
    return reply({ machineId: machine[1], enrollments, audit: history });
  }
  const event = path.match(/^\/api\/admin\/update-events\/([a-f0-9]{32})(?:\/(pause|cancel|retry))?$/);
  if (request.method === 'GET' && event && !event[2]) {
    const row = await db.get('SELECT * FROM update_events WHERE event_id=?', [event[1]]);
    if (!row) return error('UNKNOWN_EVENT', 404);
    const deliveries = await db.all('SELECT * FROM update_deliveries WHERE event_id=? ORDER BY machine_id', [event[1]]);
    const history = await db.all('SELECT * FROM update_audit WHERE event_id=? ORDER BY id', [event[1]]);
    return reply({ event: row, deliveries, audit: history });
  }
  if (request.method !== 'POST') return null;
  const base = '/api/admin/update-events';
  const tickets = path === '/api/admin/pairing-tickets';
  const revoke = path === '/api/admin/machines/revoke';
  if (!(tickets || revoke || event?.[2] || path === base || path === base + '/preview')) return null;
  const b = await readJsonBody(request, 16384);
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

async function enroll(db, b, now) {
  if (!fields(b, 'ticket', 'proof', 'controlFamilyId', 'machineId', 'epoch')
      || !matches(b.ticket, /^pair_[a-f0-9]{48}$/) || !matches(b.proof, hash)
      || !matches(b.machineId, id) || !matches(b.controlFamilyId, id) || !positive(b.epoch)) return invalid();
  const credential = randomToken('machine');
  const ticketHash = await sha256Hex(b.ticket);
  const [r] = await db.batch([
    stmt(`UPDATE pairing_tickets SET consumed_at=? WHERE ticket_hash=? AND machine_id=? AND epoch=?
      AND challenge=? AND consumed_at IS NULL AND expires_at>? AND ?=(SELECT family_id FROM update_family)
      AND epoch=(SELECT coalesce(max(epoch),0)+1 FROM machine_enrollments WHERE machine_id=?)
      AND NOT EXISTS(SELECT 1 FROM machine_enrollments WHERE machine_id=? AND revoked_at IS NULL)`,
    now, ticketHash, b.machineId, b.epoch, await sha256Hex(b.proof), now, b.controlFamilyId, b.machineId, b.machineId),
    stmt(`INSERT INTO machine_enrollments(machine_id,epoch,credential_hash,enrolled_at)
      SELECT ?,?,?,? WHERE changes()>0`, b.machineId, b.epoch, await sha256Hex(credential), now),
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

export async function handleUpdateClient({ request, path, db, now }) {
  if (!path.startsWith('/api/client/machines/') && !path.startsWith('/api/client/update-events')) return null;
  if (request.method === 'POST' && path === '/api/client/machines/enroll') {
    return enroll(db, await readJsonBody(request, 4096), now);
  }
  const token = extractBearer(request);
  const unauthorized = () => error('MACHINE_UNAUTHORIZED', 401);
  if (!matches(token, /^machine_[a-f0-9]{48}$/)) return unauthorized();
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
