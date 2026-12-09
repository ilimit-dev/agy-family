CREATE TABLE IF NOT EXISTS device_version_blocks (
  member_id TEXT NOT NULL, device_id TEXT NOT NULL,
  blocked_version TEXT, blocked_at INTEGER NOT NULL,
  recovered_version TEXT, recovered_at INTEGER,
  PRIMARY KEY (member_id, device_id)
);
INSERT OR IGNORE INTO device_version_blocks (member_id, device_id, blocked_at)
SELECT member_id, device_id, MAX(detected_at) FROM integrity_events
WHERE kind = 'version.blocked' GROUP BY member_id, device_id;
