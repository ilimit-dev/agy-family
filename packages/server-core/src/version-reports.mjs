import { safeVersion } from '../../core/src/version-recovery.mjs';
import { compareSemverStr } from './quota-alerts.mjs';

export async function deviceVersionReports(db, minimum, memberId) {
  // Include first-contact blocks that have no corresponding device telemetry yet.
  const filter = memberId ? ' WHERE member_id=?' : '';
  const rows = await db.all(`WITH keys AS (
      SELECT member_id, device_id FROM member_devices${filter} UNION
      SELECT member_id, device_id FROM device_version_blocks${filter})
    SELECT k.*, d.client_version, d.last_seen_at, b.blocked_version, b.blocked_at, b.recovered_version, b.recovered_at
    FROM keys k LEFT JOIN member_devices d USING(member_id,device_id)
    LEFT JOIN device_version_blocks b USING(member_id,device_id) ORDER BY k.member_id,k.device_id`,
    memberId ? [memberId, memberId] : []);
  const groups = new Map();
  for (const row of rows) {
    if (!groups.has(row.member_id)) groups.set(row.member_id, []);
    groups.get(row.member_id).push(row);
  }
  const minVersion = safeVersion(minimum);
  for (const [id, devices] of groups) {
    // Count suffixes once per member, including full IDs that could collide
    // with the suffix of another device. Never output a complete identifier.
    const suffixCounts = new Map();
    for (const { device_id } of devices) {
      for (let n = 4; n <= device_id.length; n++) {
        const key = device_id.slice(-n).toLowerCase();
        suffixCounts.set(key, (suffixCounts.get(key) || 0) + 1);
      }
    }
    groups.set(id, devices.map((d) => {
      const pending = d.blocked_at != null && d.recovered_at == null;
      const useRecovery = d.recovered_at != null && d.recovered_at >= d.last_seen_at;
      const version = safeVersion(pending ? d.blocked_version : useRecovery ? d.recovered_version : d.client_version);
      const below = minVersion && (!version || compareSemverStr(version, minVersion) < 0);
      const status = pending && below ? 'blocked' : below && version ? 'update' : d.recovered_at ? 'recovered' : 'ok';
      // Never reveal a full ID, even when two suffixes collide.
      let suffix = '';
      for (let n = 4; n < d.device_id.length; n++) {
        const candidate = d.device_id.slice(-n);
        if (/^[a-z0-9_-]+$/i.test(candidate) && suffixCounts.get(candidate.toLowerCase()) === 1) {
          suffix = candidate;
          break;
        }
      }
      return { suffix, version, minVersion, status, blockedAt: d.blocked_at, recoveredAt: d.recovered_at,
        observedAt: pending ? d.blocked_at : Math.max(d.last_seen_at || 0, d.recovered_at || 0) };
    }));
  }
  return groups;
}
