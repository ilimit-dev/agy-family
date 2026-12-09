// Keep in sync with the numbered update migrations.
export const UPDATE_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS update_family (
  singleton INTEGER PRIMARY KEY CHECK(singleton = 1),
  family_id TEXT NOT NULL UNIQUE
)`,
  `INSERT OR IGNORE INTO update_family VALUES (1, lower(hex(randomblob(16))))`,
  `CREATE TABLE IF NOT EXISTS machine_enrollments (
  machine_id TEXT NOT NULL,
  epoch INTEGER NOT NULL CHECK(epoch > 0),
  credential_hash TEXT UNIQUE,
  enrolled_at INTEGER NOT NULL,
  revoked_at INTEGER,
  PRIMARY KEY(machine_id, epoch)
)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS active_machine ON machine_enrollments(machine_id) WHERE revoked_at IS NULL`,
  `CREATE TABLE IF NOT EXISTS pairing_tickets (
  ticket_hash TEXT PRIMARY KEY,
  machine_id TEXT NOT NULL,
  epoch INTEGER NOT NULL,
  challenge TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  consumed_at INTEGER
)`,
  `CREATE TABLE IF NOT EXISTS update_events (
  event_id TEXT PRIMARY KEY,
  target_version TEXT NOT NULL,
  targets_json TEXT NOT NULL,
  release_digest TEXT NOT NULL,
  trust_epoch INTEGER NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('active','paused','cancelled')),
  revision INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
)`,
  `CREATE TABLE IF NOT EXISTS update_deliveries (
  event_id TEXT NOT NULL REFERENCES update_events(event_id),
  machine_id TEXT NOT NULL,
  epoch INTEGER NOT NULL,
  attempt INTEGER NOT NULL DEFAULT 1,
  state TEXT NOT NULL CHECK(state IN ('pending','claimed','healthy','failed','cancelled')),
  claim_id TEXT,
  PRIMARY KEY(event_id, machine_id, epoch)
)`,
  `CREATE INDEX IF NOT EXISTS machine_deliveries ON update_deliveries(machine_id, epoch, state)`,
  `CREATE TABLE IF NOT EXISTS update_acks (
  event_id TEXT NOT NULL,
  machine_id TEXT NOT NULL,
  epoch INTEGER NOT NULL,
  attempt INTEGER NOT NULL,
  claim_id TEXT NOT NULL,
  outcome TEXT NOT NULL,
  received_at INTEGER NOT NULL,
  PRIMARY KEY(event_id, machine_id, epoch, attempt)
)`,
  `CREATE TABLE IF NOT EXISTS update_audit (
  id INTEGER PRIMARY KEY,
  action TEXT NOT NULL,
  event_id TEXT,
  machine_id TEXT,
  epoch INTEGER,
  at INTEGER NOT NULL
)`,
  `CREATE INDEX IF NOT EXISTS event_audit ON update_audit(event_id, id)`,
  `CREATE TABLE IF NOT EXISTS update_profile_proofs (
  challenge_hash TEXT PRIMARY KEY,
  proof_hash TEXT UNIQUE,
  machine_id TEXT NOT NULL,
  epoch INTEGER NOT NULL,
  profile_id TEXT NOT NULL,
  member_id TEXT NOT NULL,
  member_device_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  associated_at INTEGER
)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS associated_profile ON update_profile_proofs(machine_id, epoch, profile_id) WHERE associated_at IS NOT NULL`,
];
