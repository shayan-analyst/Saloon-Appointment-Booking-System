require('./env');
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');
// Fresh database per test run: schema + RLS policies + reference data + demo structure (3 salons, 7 branches, 39 staff)
module.exports = async () => {
  const url = new URL(process.env.ADMIN_DATABASE_URL);
  const dbName = url.pathname.slice(1);
  url.pathname = '/postgres';
  const root = new Client({ connectionString: url.toString() });
  await root.connect();
  await root.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
  await root.query(`CREATE DATABASE ${dbName}`);
  await root.end();
  const c = new Client({ connectionString: process.env.ADMIN_DATABASE_URL });
  await c.connect();
  const dir = path.join(__dirname, '..', 'src', 'db');
  const sql = (f) => fs.readFileSync(path.join(dir, f), 'utf8');
  await c.query(sql('schema.sql'));
  await c.query(sql('policies.sql'));
  await c.query("ALTER ROLE groomslot_app PASSWORD 'groomslot_app'");
  // FORCE RLS applies to the table owner too: load seed data as the platform role in one transaction
  await c.query("BEGIN; SELECT set_config('app.role','platform',true);");
  await c.query(sql('reference.sql'));
  await c.query(sql('demo_structure.sql'));
  await c.query('COMMIT');
  await c.end();
};
