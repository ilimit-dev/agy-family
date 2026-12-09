// Cloudflare Workers + D1 entrypoint for agy-family.
// Zero npm runtime dependencies — runs cleanly on Cloudflare's free tier,
// including scheduled() Cron Triggers for proactive offline member alerts.

import { checkOfflineMembersAndAlert, createApp, syncServerPricingCache } from '../../server-core/src/index.mjs';
import { UPDATE_SCHEMA } from '../../server-core/src/update-schema.mjs';
import { ensureSchema } from '../../server-core/src/schema.mjs';

// Cache schema initialization per D1 binding instance within a Worker isolate so we do NOT
// burn DDL round-trips against D1 on every single HTTP request.
const businessMigrations = new WeakMap();
const updateMigrations = new WeakMap();

export function createD1Adapter(d1) {
  if (!d1 || typeof d1.prepare !== 'function') {
    throw new Error('Cloudflare D1 binding "DB" is missing. Check wrangler.jsonc.');
  }
  const bindStmt = (sql, params = []) => (params.length > 0 ? d1.prepare(sql).bind(...params) : d1.prepare(sql));

  return {
    async all(sql, params = []) {
      const res = await bindStmt(sql, params).all();
      return Array.isArray(res?.results) ? res.results : [];
    },
    async get(sql, params = []) {
      const row = await bindStmt(sql, params).first();
      return row ?? null;
    },
    async run(sql, params = []) {
      return bindStmt(sql, params).run();
    },
    async batch(statements = []) {
      if (!Array.isArray(statements) || statements.length === 0) return [];
      if (typeof d1.batch === 'function') {
        const prepared = statements.map((s) => bindStmt(s.sql, s.params || []));
        return d1.batch(prepared);
      }
      const results = [];
      for (const s of statements) {
        results.push(await bindStmt(s.sql, s.params || []).run());
      }
      return results;
    },
  };
}

function migrateOnce(cache, binding, migrate) {
  let pending = cache.get(binding);
  if (!pending) {
    pending = migrate().catch((err) => {
      cache.delete(binding);
      throw err;
    });
    cache.set(binding, pending);
  }
  return pending;
}

function extractEnvDefaults(env = {}) {
  const envDefaults = {};
  if (env.BOARD_TITLE) envDefaults.boardTitle = env.BOARD_TITLE;
  if (env.BOARD_VIEW_KEY) envDefaults.boardViewKey = env.BOARD_VIEW_KEY;
  if (env.DEFAULT_DAILY_CAP_USD) envDefaults.defaultDailyCapUsd = Number(env.DEFAULT_DAILY_CAP_USD);
  if (env.DEFAULT_WEEKLY_CAP_USD) envDefaults.defaultWeeklyCapUsd = Number(env.DEFAULT_WEEKLY_CAP_USD);
  if (env.DEFAULT_CYCLE_CAP_USD) envDefaults.defaultCycleCapUsd = Number(env.DEFAULT_CYCLE_CAP_USD);
  if (env.TIMEZONE_OFFSET_MIN) envDefaults.timezoneOffsetMin = Number(env.TIMEZONE_OFFSET_MIN);
  if (env.CREDITS_PER_USD) envDefaults.creditsPerUsd = Number(env.CREDITS_PER_USD);
  return envDefaults;
}

export default {
  async fetch(request, env) {
    const db = createD1Adapter(env.DB);
    await migrateOnce(businessMigrations, env.DB, () => ensureSchema(db, { businessOnly: true }));

    const app = createApp({
      db,
      adminKey: String(env.AGY_FAMILY_ADMIN_KEY || '').trim(),
      publicBaseUrl: String(env.PUBLIC_BASE_URL || '').trim(),
      envDefaults: extractEnvDefaults(env),
      runtime: 'cloudflare-workers',
      autoMigrate: false,
      // Legacy board requests do not need the control schema. Initialize it in
      // one native batch only when a control route actually needs its tables.
      initUpdateSchema: () => migrateOnce(updateMigrations, env.DB, () => db.batch(UPDATE_SCHEMA.map((sql) => ({ sql })))),
    });
    return app(request);
  },

  async scheduled(_event, env, ctx) {
    const db = createD1Adapter(env.DB);
    await migrateOnce(businessMigrations, env.DB, () => ensureSchema(db, { businessOnly: true }));
    const work = Promise.allSettled([
      checkOfflineMembersAndAlert(db, { envDefaults: extractEnvDefaults(env) }),
      syncServerPricingCache(db, { force: false }),
    ]);
    if (ctx && typeof ctx.waitUntil === 'function') {
      ctx.waitUntil(work);
    } else {
      await work;
    }
  },
};
