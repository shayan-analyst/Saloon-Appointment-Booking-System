// Runs on every start of the hosted API: migrate (idempotent) and, only when asked and
// only on an empty database, load the demo salons from data/demo-data.xlsx.
const { Client } = require('pg');
const cfg = require('../config');
const { migrate } = require('./migrate');
const { seed } = require('./seed');

(async () => {
  await migrate();
  if (process.env.SEED_DEMO === 'true') {
    const c = new Client({ connectionString: cfg.adminDatabaseUrl });
    await c.connect();
    const n = (await c.query('SELECT count(*)::int AS n FROM tenants')).rows[0].n;
    await c.end();
    if (n === 0) { await seed(); console.log('Demo data loaded'); } else console.log('Demo data skipped (database not empty)');
  }
  console.log('Database ready');
})().catch((e) => { console.error(e); process.exit(1); });
