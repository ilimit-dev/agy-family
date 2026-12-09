import { DatabaseSync } from 'node:sqlite';

// Realistic Cloudflare D1 binding shim backed by node:sqlite (including d1.batch() + query counters)
export function createMockD1Binding(queryBudget = Infinity) {
  const sqlite = new DatabaseSync(':memory:');
  const stats = { ddlCount: 0, batchCalls: 0, queries: 0 };

  function countQuery() {
    if (++stats.queries > queryBudget) throw new Error('D1 query budget exceeded');
  }

  return {
    stats,
    close: () => sqlite.close(),
    prepare(sql) {
      let bound = [];
      const execRun = () => {
        countQuery();
        if (/^\s*CREATE\s+(TABLE|INDEX)/i.test(sql)) stats.ddlCount += 1;
        const ps = sqlite.prepare(sql);
        const info = bound.length > 0 ? ps.run(...bound) : ps.run();
        return { success: true, meta: { changes: info.changes } };
      };
      const stmt = {
        _execRun: execRun,
        bind(...params) {
          bound = params;
          return stmt;
        },
        async all() {
          countQuery();
          const ps = sqlite.prepare(sql);
          const results = bound.length > 0 ? ps.all(...bound) : ps.all();
          return { results, success: true };
        },
        async first() {
          countQuery();
          const ps = sqlite.prepare(sql);
          return (bound.length > 0 ? ps.get(...bound) : ps.get()) ?? null;
        },
        async run() {
          return execRun();
        },
      };
      return stmt;
    },
    async batch(stmts) {
      stats.batchCalls += 1;
      const out = [];
      sqlite.exec('BEGIN IMMEDIATE');
      try {
        for (const s of stmts) out.push(s._execRun());
        sqlite.exec('COMMIT');
        return out;
      } catch (err) {
        sqlite.exec('ROLLBACK');
        throw err;
      }
    },
  };
}
