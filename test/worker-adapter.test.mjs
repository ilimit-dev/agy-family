import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createMockD1Binding } from './fixtures/d1.mjs';
import test from 'node:test';
import { sha256Hex } from '../packages/server-core/src/crypto.mjs';
import { SERVER_VERSION } from '../packages/server-core/src/index.mjs';
import workerEntry, { createD1Adapter } from '../packages/worker/src/index.mjs';

test('Cloudflare Worker D1 adapter runs schema once per isolate, batches sync writes, and serves board identically', async () => {
  const mockD1 = createMockD1Binding();
  try {
    const env = {
      DB: mockD1,
      AGY_FAMILY_ADMIN_KEY: 'worker-admin-secret',
      BOARD_TITLE: 'Worker Test Family',
    };

    const healthRes = await workerEntry.fetch(new Request('https://demo.workers.dev/health'), env);
    const health = await healthRes.json();
    assert.equal(health.ok, true);
    assert.equal(health.version, SERVER_VERSION);
    assert.equal(health.runtime, 'cloudflare-workers');
    const ddlAfterFirstReq = mockD1.stats.ddlCount;
    assert.ok(ddlAfterFirstReq >= 5);

    const createRes = await workerEntry.fetch(
      new Request('https://demo.workers.dev/api/admin/members', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Admin-Key': 'worker-admin-secret' },
        body: JSON.stringify({ name: 'WorkerMember', color: '#34d399', dailyCapUsd: 12 }),
      }),
      env,
    );
    assert.equal(createRes.status, 201);
    const created = await createRes.json();
    assert.ok(created.inviteUri.startsWith('agyfam://join?d='));

    const syncRes = await workerEntry.fetch(
      new Request('https://demo.workers.dev/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${created.token}` },
        body: JSON.stringify({
          deviceId: 'cf_dev_1',
          client: { kind: 'extension', version: '0.2.0' },
          buckets: [
            {
              hourMs: Math.floor(Date.now() / 3_600_000) * 3_600_000,
              source: 'desktop',
              model: 'Claude Sonnet 4.6',
              inputTokens: 500_000,
              outputTokens: 50_000,
              cacheReadTokens: 0,
              steps: 4,
            },
          ],
        }),
      }),
      env,
    );
    const synced = await syncRes.json();
    assert.equal(synced.ok, true);
    assert.equal(synced.member.dailyUsedUsd, 2.25);
    assert.ok(mockD1.stats.batchCalls >= 1, 'Expected Worker sync to use native D1 batch()');

    const boardRes = await workerEntry.fetch(new Request('https://demo.workers.dev/api/board?period=today'), env);
    const board = await boardRes.json();
    assert.equal(board.boardTitle, 'Worker Test Family');
    assert.equal(board.summary.totalUsd, 2.25);
    assert.equal(board.members.length, 1);

    // Schema migration MUST have been cached per isolate across all 4 requests!
    assert.equal(mockD1.stats.ddlCount, ddlAfterFirstReq);

    // Scheduled Cron handler runs cleanly without throwing
    let waited = null;
    await workerEntry.scheduled(
      { cron: '0 */6 * * *' },
      env,
      { waitUntil: (p) => { waited = p; } },
    );
    if (waited) await waited;

    assert.throws(() => createD1Adapter(null));
  } finally {
    mockD1.close();
  }
});

test('Worker auth counters survive fresh request handlers and binding wrappers, with separate scopes, reset and expiry', async (t) => {
  const d1 = createMockD1Binding();
  t.after(() => d1.close());
  const env = { DB: d1, AGY_FAMILY_ADMIN_KEY: 'admin-test', BOARD_VIEW_KEY: 'view-test' };
  const call = (path, method = 'GET', headers = {}) => workerEntry.fetch(new Request(`https://board.test${path}`, {
    method, headers: { 'CF-Connecting-IP': '192.0.2.1', ...headers },
  }), env);
  const admin = () => call('/api/admin/overview');
  const view = () => call('/api/board');
  const ticket = () => call('/api/auth/ticket', 'POST');
  const login = () => call('/api/admin/overview', 'GET', { 'X-Admin-Key': 'admin-test' });
  for (let n = 0; n < 4; n++) assert.equal((await admin()).status, 401);
  assert.equal((await login()).status, 200);
  for (let n = 0; n < 5; n++) assert.equal((await admin()).status, 401);
  // Simulate a fresh isolate referring to the same D1 database.
  env.DB = { prepare: d1.prepare, batch: d1.batch };
  const locked = await login();
  assert.equal(locked.status, 429);
  assert.ok(Number(locked.headers.get('Retry-After')) > 0);
  assert.equal((await call('/api/admin/overview', 'GET', { 'X-Admin-Key': 'admin-test', 'CF-Connecting-IP': '192.0.2.2' })).status, 200);
  for (const attempt of [ticket, view]) {
    for (let n = 0; n < 5; n++) assert.equal((await attempt()).status, 401);
    assert.equal((await attempt()).status, 429);
  }
  await d1.prepare('UPDATE auth_failures SET last_failure_at = 0').run();
  assert.equal((await login()).status, 200);
  assert.equal((await ticket()).status, 401);
  assert.equal((await view()).status, 401);
  assert.equal((await d1.prepare('SELECT MAX(failures) AS n FROM auth_failures').first()).n, 1);
});

test('Worker ticket consumption creates exactly one session per valid ticket under concurrent delivery', async (t) => {
  const d1 = createMockD1Binding();
  t.after(() => d1.close());
  const env = { DB: d1, AGY_FAMILY_ADMIN_KEY: 'admin-test' };
  const mint = async () => (await workerEntry.fetch(new Request('https://board.test/api/auth/ticket', {
    method: 'POST', headers: { 'X-Admin-Key': 'admin-test' },
  }), env)).json();
  const redeem = (url) => workerEntry.fetch(new Request(url), env);
  const { enterUrl } = await mint();
  const results = await Promise.all([redeem(enterUrl), redeem(enterUrl)]);
  assert.deepEqual(results.map((r) => r.status).sort(), [302, 401]);
  assert.equal(results.filter((r) => r.headers.has('Set-Cookie')).length, 1);
  const expired = await mint();
  await d1.prepare('UPDATE web_tickets SET expires_at = 0').run();
  assert.equal((await redeem(expired.enterUrl)).status, 401);
  assert.equal((await d1.prepare('SELECT COUNT(*) AS n FROM web_sessions').first()).n, 1);
});

test('first homepage request fits the D1 Free budget on empty and already migrated databases', async (t) => {
  const d1 = createMockD1Binding(50);
  t.after(() => d1.close());
  // Each wrapper is a fresh isolate cache key pointing to the same database.
  for (const binding of [d1, { prepare: d1.prepare, batch: d1.batch }]) {
    d1.stats.queries = 0;
    const response = await workerEntry.fetch(new Request('https://board.test/'), { DB: binding });
    assert.equal(response.status, 200);
    assert.ok((await response.text()).includes('<html'));
    assert.ok(d1.stats.queries <= 50);
    t.diagnostic('cold homepage queries: ' + d1.stats.queries);
  }
});

test('cold homepage upgrades a populated first-version D1 database within budget', async (t) => {
  const d1 = createMockD1Binding(50);
  t.after(() => d1.close());
  const initial = readFileSync(new URL('../packages/worker/migrations/0001_init.sql', import.meta.url), 'utf8');
  for (const sql of initial.split(';').filter((s) => s.trim())) await d1.prepare(sql).run();
  await d1.prepare("INSERT INTO members(id,name,token_hash,created_at) VALUES ('old','Existing','hash',1)").run();
  d1.stats.queries = 0;
  const response = await workerEntry.fetch(new Request('https://board.test/'), { DB: d1 });
  assert.equal(response.status, 200);
  t.diagnostic('legacy cold homepage queries: ' + d1.stats.queries);
  d1.stats.queries = 0;
  const member = await d1.prepare("SELECT name,role,lock_mode FROM members WHERE id='old'").first();
  assert.deepEqual({ ...member }, { name: 'Existing', role: 'member', lock_mode: 'auto' });
});

for (const runtime of ['budget fixture', ...(process.env.MINIFLARE_MODULE ? ['workerd D1'] : [])]) {
  test(runtime + ' serves the first Bearer identity request on a populated 0001 database within 50 queries', async (t) => {
    let d1;
    if (runtime === 'workerd D1') {
      const { Miniflare } = await import(process.env.MINIFLARE_MODULE);
      const mf = new Miniflare({ modules: true, script: 'export default {}', d1Databases: ['DB'] });
      t.after(() => mf.dispose());
      d1 = await mf.getD1Database('DB');
    } else {
      d1 = createMockD1Binding();
      t.after(() => d1.close());
    }
    const initial = readFileSync(new URL('../packages/worker/migrations/0001_init.sql', import.meta.url), 'utf8');
    for (const sql of initial.split(';').filter((s) => s.trim())) await d1.prepare(sql).run();
    const token = 'legacy-test-member';
    await d1.prepare("INSERT INTO members(id,name,token_hash,created_at) VALUES ('old','Existing',?,1)")
      .bind(await sha256Hex(token)).run();

    // Count every statement the production adapter prepares, including each batch element.
    let queries = 0;
    const env = { AGY_FAMILY_ADMIN_KEY: 'test-admin', DB: {
      prepare(sql) {
        assert.ok(++queries <= 50, 'D1 Free query budget exceeded');
        return d1.prepare(sql);
      },
      batch: (statements) => d1.batch(statements),
    } };
    const response = await workerEntry.fetch(new Request('https://board.test/api/auth/me', {
      headers: { Authorization: 'Bearer ' + token },
    }), env);
    assert.equal(response.status, 200);
    const identity = await response.json();
    assert.equal(identity.authenticated, true);
    assert.equal(identity.memberId, 'old');
    t.diagnostic('legacy cold authenticated identity queries: ' + queries);

    // A later control request on the same isolate must initialize and serve its own schema.
    queries = 0;
    const machine = await workerEntry.fetch(new Request('https://board.test/api/admin/machines/' + '0'.repeat(32), {
      headers: { 'X-Admin-Key': env.AGY_FAMILY_ADMIN_KEY },
    }), env);
    assert.equal(machine.status, 200);
    assert.deepEqual((await machine.json()).enrollments, []);
  });
}
