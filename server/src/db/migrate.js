const fs = require('fs');
const path = require('path');
const { Client } = require('pg');
const cfg = require('../config');

async function migrate({ reset = false, url = cfg.adminDatabaseUrl } = {}) {
  const c = new Client({ connectionString: url });
  await c.connect();
  try {
    if (reset) {
      await c.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    }
    const exists = (await c.query("SELECT to_regclass('public.tenants') AS t")).rows[0].t;
    if (!exists) await c.query(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'));
    await c.query(fs.readFileSync(path.join(__dirname, 'policies.sql'), 'utf8'));
    // Hosted databases must not keep the development password of the app role
    const pw = process.env.APP_DB_PASSWORD;
    if (pw) await c.query(`ALTER ROLE groomslot_app PASSWORD '${pw.replace(/'/g, "''")}'`);
    else if (cfg.env === 'production') throw new Error('APP_DB_PASSWORD must be set in production');
  } finally {
    await c.end();
  }
}
module.exports = { migrate };
if (require.main === module) {
  migrate({ reset: process.argv.includes('--reset') })
    .then(() => console.log('Migration finished'))
    .catch((e) => { console.error(e); process.exit(1); });
}
