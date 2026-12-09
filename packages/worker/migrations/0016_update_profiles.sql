CREATE TABLE IF NOT EXISTS update_profile_proofs (
  challenge_hash TEXT PRIMARY KEY,
  proof_hash TEXT UNIQUE,
  machine_id TEXT NOT NULL,
  epoch INTEGER NOT NULL,
  profile_id TEXT NOT NULL,
  member_id TEXT NOT NULL,
  member_device_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  associated_at INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS associated_profile ON update_profile_proofs(machine_id, epoch, profile_id) WHERE associated_at IS NOT NULL;
