// Exports the live data to an Excel workbook (no password hashes). Useful for backups on GitHub,
// for handing data to Power BI / Microsoft Fabric, or for the owner's reports.
const path = require('path');
const { Client } = require('pg');
const cfg = require('../config');
const { writeWorkbook } = require('./demoData');

const TABLES = {
  tenants: 'SELECT tenant_id, salon_name, slug, status, plan_id FROM tenants ORDER BY 1',
  tenant_settings: 'SELECT * FROM tenant_settings ORDER BY 1',
  branches: 'SELECT * FROM branches ORDER BY 1',
  business_hours: 'SELECT * FROM business_hours ORDER BY tenant_id, branch_id, weekday',
  users: 'SELECT user_id, tenant_id, branch_id, role, name, email, phone, device_user_id, status FROM users ORDER BY 1',
  services: 'SELECT * FROM services ORDER BY 1',
  bookings: 'SELECT * FROM bookings ORDER BY 1',
  booking_items: 'SELECT * FROM booking_items ORDER BY 1',
  payments: 'SELECT * FROM payments ORDER BY 1',
  attendance_logs: 'SELECT * FROM attendance_logs ORDER BY 1',
  feedback: 'SELECT * FROM feedback ORDER BY 1',
};
async function exportAll(file, url = cfg.adminDatabaseUrl) {
  const c = new Client({ connectionString: url });
  await c.connect();
  try {
    const sheets = {};
    for (const [name, sql] of Object.entries(TABLES)) {
      const r = await c.query(sql);
      sheets[name] = r.rows.length ? r.rows : [Object.fromEntries(r.fields.map((f) => [f.name, null]))].slice(0, 0);
      if (!r.rows.length) sheets[name] = [];
    }
    await writeWorkbook(sheets, file);
  } finally { await c.end(); }
}
module.exports = { exportAll };
if (require.main === module) {
  const out = process.argv[2] || path.join(__dirname, '..', '..', '..', 'data', 'export.xlsx');
  exportAll(out).then(() => console.log('exported to', out)).catch((e) => { console.error(e); process.exit(1); });
}
