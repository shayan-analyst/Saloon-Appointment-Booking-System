// Every query runs inside a transaction that carries the tenant id and role as
// transaction-local settings, so PostgreSQL row-level security sees the same tenant
// the API resolved. set_config(..., true) keeps the value on ONE connection for the
// life of the transaction only, so pooled connections never leak it.
const { Pool, types } = require('pg');
const cfg = require('../config');
types.setTypeParser(1700, parseFloat); // numeric -> number
types.setTypeParser(20, (v) => parseInt(v, 10)); // bigint (count) -> number
const pool = new Pool({ connectionString: cfg.databaseUrl, max: process.env.VERCEL ? 3 : 10, idleTimeoutMillis: 10_000 });

async function run(ctx, fn) {
  const client = await pool.connect();
  // one statement at a time per connection (handlers may fire several queries with Promise.all)
  const raw = client.query.bind(client); let chain = Promise.resolve();
  client.query = (...a) => { const p = chain.then(() => raw(...a)); chain = p.catch(() => {}); return p; };
  try {
    await client.query('BEGIN');
    await client.query("SELECT set_config('app.tenant_id', $1, true), set_config('app.role', $2, true)",
      [ctx.tenantId == null ? '' : String(ctx.tenantId), ctx.role || 'tenant']);
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}
const withTenant = (tenantId, fn) => run({ tenantId, role: 'tenant' }, fn);
// Platform-level work only: login, public salon directory, Super Admin console
const withPlatform = (fn) => run({ tenantId: null, role: 'platform' }, fn);
module.exports = { pool, withTenant, withPlatform };
