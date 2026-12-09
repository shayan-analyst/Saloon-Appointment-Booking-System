// Builds a database from scratch: schema, row-level security, reference data (plans, permissions, role templates),
// demo structure (3 salons, 7 branches, 39 staff, customers) and demo activity (bookings, payments, reviews, attendance).
// Usage: ADMIN_DATABASE_URL=... node src/db/setup.js [--reset] [--no-activity]
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');
const cfg = require('../config');
const sql = (f) => fs.readFileSync(path.join(__dirname, f), 'utf8');

async function setup({ reset = false, activity = true, url = cfg.adminDatabaseUrl } = {}) {
  const c = new Client({ connectionString: url });
  await c.connect();
  try {
    if (reset) await c.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await c.query(sql('schema.sql'));
    await c.query(sql('policies.sql'));
    const pw = process.env.APP_DB_PASSWORD || 'groomslot_app';
    await c.query(`ALTER ROLE groomslot_app PASSWORD '${pw.replace(/'/g, "''")}'`);
    // FORCE row-level security also binds the owner, so seed as the platform role inside one transaction
    await c.query("BEGIN; SELECT set_config('app.role','platform',true);");
    await c.query(sql('reference.sql'));
    await c.query(sql('demo_structure.sql'));
    if (activity) {
      await c.query(sql('demo_activity.sql'));
      await c.query("SELECT seed_activity('xypex-studio',10,40,10), seed_activity('glow-theory',8,40,10), seed_activity('evolve',5,40,10)");
      await c.query('DROP FUNCTION seed_activity(text,int,int,int)');
    }
    await c.query('COMMIT');
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { await c.end(); }
}
module.exports = { setup };
if (require.main === module) {
  setup({ reset: process.argv.includes('--reset'), activity: !process.argv.includes('--no-activity') })
    .then(() => console.log('Database ready'))
    .catch((e) => { console.error(e); process.exit(1); });
}
