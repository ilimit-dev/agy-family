// Local-only adjustment for a replayed hourly bucket whose source history shrank.
// Subsequent scans add new usage to the replayed total. A restored observation
// replaces its carried contribution instead of charging it again.
import { bucketKey, estimateUsageUsd, toHourBucketMs } from '../../core/src/index.mjs';

const counters = ['inputTokens', 'outputTokens', 'cacheReadTokens', 'thinkingTokens', 'steps'];

function observations(cache, keys) {
  const groups = new Map();
  for (const record of Object.values(cache || {})) {
    const occurrences = new Map();
    for (const [i, e] of (record.entries || []).entries()) {
      const key = bucketKey({ hourMs: toHourBucketMs(e.ts), source: e.source, model: e.model });
      if (!keys.has(key)) continue;
      const session = record.stepSessions?.[i] || record.watermark || record.session;
      const id = JSON.stringify([session, record.fingerprints?.[i], e.ts, e.input, e.output, e.cacheRead, e.thinking]);
      const count = (occurrences.get(id) || 0) + 1;
      occurrences.set(id, count);
      if (!groups.has(key)) groups.set(key, new Map());
      const rows = groups.get(key);
      // Scanner-attributed copies of a step in migrated/forked databases share a logical owner.
      rows.set(id, Math.max(count, rows.get(id) || 0));
    }
  }
  return groups;
}

function remainingBasis(basis, live) {
  const absent = counters.map(() => 0);
  const missing = new Map();
  for (const [id, atLoss, lost] of basis.missing) {
    const returned = Math.min(lost, Math.max(0, (live?.get(id) || 0) - atLoss));
    const [, , , input, output, cache, thinking] = JSON.parse(id);
    [input, output, cache, thinking, 1].forEach((v, i) => { absent[i] += (lost - returned) * (v || 0); });
    if (lost > returned) missing.set(id, lost - returned);
  }
  return { offset: basis.offset.map((limit, i) => Math.min(limit, absent[i])), missing };
}

export function reconcileReplayTotals(fresh, pending, bases, previousCache, currentCache, localHashes, canReplay) {
  const affected = new Map();
  // Delta scans omit unchanged buckets. Recover their local counters from
  // the scan fingerprint, or use zero if the bucket disappeared entirely.
  if (canReplay) {
    for (const [key, old] of pending) {
      const hash = localHashes[key];
      if (!hash) affected.set(key, null);
      else if (!bases[key]) {
        const values = hash.split(':').map(Number);
        if (counters.some((f, i) => old[f] > values[i])) {
          const local = { ...old };
          counters.forEach((f, i) => { local[f] = values[i]; });
          affected.set(key, local);
        }
      }
    }
  }
  for (const b of fresh) {
    const key = bucketKey(b);
    const old = pending.get(key);
    if (canReplay && (bases[key] || (old && counters.some(f => old[f] > (b[f] || 0))))) {
      affected.set(key, b);
    } else {
      affected.delete(key);
      const merged = { ...b };
      if (old) {
        for (const f of [...counters, 'estUsd']) merged[f] = Math.max(old[f] || 0, b[f] || 0);
      }
      pending.set(key, merged);
    }
  }
  if (!affected.size) return false;

  const live = observations(currentCache, affected);
  let prior;
  let changed = false;
  for (const [key, b] of affected) {
    if (!b && live.has(key)) continue; // On disk, just outside this scan's window.
    const rows = live.get(key);
    const old = pending.get(key);
    const { offset, missing } = remainingBasis(bases[key] || { offset: counters.map(() => 0), missing: [] }, rows);
    // Add only the shortfall against the already attributed journal. Raw cache
    // observations identify returning steps but cannot create billable usage.
    if (old && counters.some((f, i) => old[f] > (b?.[f] || 0) + offset[i])) {
      prior ??= observations(previousCache, affected);
      for (const [id, count] of prior.get(key) || []) {
        const lost = count - (rows?.get(id) || 0);
        if (lost > 0) missing.set(id, (missing.get(id) || 0) + lost);
      }
      counters.forEach((f, i) => { offset[i] = Math.max(offset[i], (old[f] || 0) - (b?.[f] || 0)); });
      bases[key] = {
        floor: counters.map((f, i) => Math.max(old[f] || 0, bases[key]?.floor[i] || 0)),
        offset,
        missing: Array.from(missing, ([id, lost]) => [id, rows?.get(id) || 0, lost]),
      };
      changed = true;
    }
    if (!b) continue;
    const projected = { ...b };
    const floor = bases[key]?.floor;
    counters.forEach((f, i) => { projected[f] = Math.max(floor?.[i] || 0, (b[f] || 0) + offset[i]); });
    projected.estUsd = estimateUsageUsd({ model: b.model, input: projected.inputTokens,
      output: projected.outputTokens, cacheRead: projected.cacheReadTokens });
    pending.set(key, projected);
  }
  return changed;
}

// Store only higher acknowledged counters; repeated ACKs are idempotent.
export function advanceReplayFloor(basis, bucket) {
  if (!basis || !counters.some((f, i) => bucket[f] > basis.floor[i])) return false;
  basis.floor = counters.map((f, i) => Math.max(basis.floor[i], bucket[f] || 0));
  return true;
}
