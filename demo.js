// Runs game-server.js against an in-memory Postgres (pglite) so no database is needed for testing.
const { PGlite } = require('@electric-sql/pglite');
const db = new PGlite();
let chain = Promise.resolve();
const lock = () => { let rel; const p = new Promise((r) => (rel = r)); const prev = chain; chain = chain.then(() => p); return prev.then(() => rel); };
const run = async (sql, params) => {
  if (!params || !params.length) { if (/;\s*\S/.test(sql.trim().replace(/;$/, ''))) { await db.exec(sql); return { rows: [], rowCount: 0 }; } }
  const r = await db.query(sql, params);
  return { rows: r.rows, rowCount: r.affectedRows ?? r.rows.length };
};
class Pool {
  async query(sql, params) { const rel = await lock(); try { return await run(sql, params); } finally { rel(); } }
  async connect() { const rel = await lock(); return { query: (s, p) => run(s, p), release: rel }; }
}
require.cache[require.resolve('pg')] = { id: 'pg', filename: 'pg', loaded: true, exports: { Pool } };
process.env.DATABASE_URL = process.env.DATABASE_URL || 'mock';
// Demo only: hold the Next button for a moment so each card can be rated.
process.env.NEXT_DELAY_MS = process.env.NEXT_DELAY_MS || '5000';
const { app } = require('./game-server.js');
const PORT = process.env.PORT || 3000;
require('http').createServer(app).listen(PORT, () => console.log('Demo server (in-memory database) on port ' + PORT));
