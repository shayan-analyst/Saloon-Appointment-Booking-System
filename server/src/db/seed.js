// Loads the demo data workbook (data/demo-data.xlsx, Appendix A of the report) into PostgreSQL.
const bcrypt = require('bcryptjs');
const { Client } = require('pg');
const cfg = require('../config');
const { readWorkbook, FILE } = require('./demoData');

const DEMO_PASSWORD = process.env.DEMO_PASSWORD || 'Password@123';
const hhmm = (v) => (v == null ? null : String(v).slice(0, 5));
const bool = (v) => v === true || String(v).toUpperCase() === 'TRUE';

async function seed({ url = cfg.adminDatabaseUrl, file = FILE } = {}) {
  const data = await readWorkbook(file);
  const c = new Client({ connectionString: url });
  await c.connect();
  const hash = bcrypt.hashSync(DEMO_PASSWORD, cfg.bcryptRounds);
  const q = (t, p) => c.query(t, p);
  try {
    await q('BEGIN');
    await q("SET LOCAL app.role = 'platform'");
    const plans = {};
    for (const p of data.plans) {
      const features = typeof p.features === 'string' ? JSON.parse(p.features) : p.features;
      plans[p.name] = (await q('INSERT INTO saas_plans(name, monthly_price, max_barbers, features) VALUES ($1,$2,$3,$4) ON CONFLICT (name) DO UPDATE SET monthly_price=EXCLUDED.monthly_price, max_barbers=EXCLUDED.max_barbers, features=EXCLUDED.features RETURNING plan_id',
        [p.name, p.monthly_price, p.max_barbers, features])).rows[0].plan_id;
    }
    await q("INSERT INTO users(role,name,email,phone,password_hash) VALUES ('Admin','Platform Admin','admin@groomslot.test','0300-0000000',$1) ON CONFLICT DO NOTHING", [hash]);

    for (const s of data.salons) {
      const t = await q("INSERT INTO tenants(plan_id, salon_name, slug, status) VALUES ($1,$2,$3,'Active') ON CONFLICT (slug) DO NOTHING RETURNING tenant_id", [plans[s.plan], s.salon_name, s.slug]);
      if (!t.rowCount) continue;
      const tid = t.rows[0].tenant_id;
      await q('INSERT INTO tenant_settings(tenant_id,advance_required,advance_percent,cancel_window_hrs,slot_hold_min,no_show_policy) VALUES ($1,$2,$3,$4,$5,$6)', [tid, bool(s.advance_required), s.advance_percent, s.cancel_window_hrs, s.slot_hold_min, s.no_show_policy]);
      const hours = data.hours.filter((h) => h.slug === s.slug);
      for (const h of hours) await q('INSERT INTO business_hours(tenant_id,weekday,open_time,close_time,is_closed) VALUES ($1,$2,$3,$4,$5)', [tid, h.weekday, hhmm(h.open_time), hhmm(h.close_time), bool(h.is_closed)]);
      const sid = {};
      for (const sv of data.services.filter((x) => x.slug === s.slug)) sid[sv.name] = (await q('INSERT INTO services(tenant_id,name,duration_min,price) VALUES ($1,$2,$3,$4) RETURNING service_id', [tid, sv.name, sv.duration_min, sv.price])).rows[0].service_id;
      let i = 0;
      for (const m of data.staff.filter((x) => x.slug === s.slug)) {
        i++;
        const uid = (await q('INSERT INTO users(tenant_id,role,name,email,phone,password_hash,device_user_id) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING user_id',
          [tid, m.role, m.name, m.email, m.phone, hash, m.role === 'Owner' ? null : `${s.slug.toUpperCase()}-${i}`])).rows[0].user_id;
        if (m.role !== 'Barber') continue;
        const skills = m.skills === 'all' ? Object.keys(sid) : String(m.skills).split(',').map((x) => x.trim()).filter(Boolean);
        for (const n of skills) {
          if (!sid[n]) throw new Error(`Unknown service "${n}" for ${m.name}`);
          await q('INSERT INTO barber_services(tenant_id,barber_id,service_id) VALUES ($1,$2,$3)', [tid, uid, sid[n]]);
        }
        for (const h of hours.filter((x) => !bool(x.is_closed))) await q('INSERT INTO work_schedules(tenant_id,barber_id,weekday,start_time,end_time,break_start,break_end) VALUES ($1,$2,$3,$4,$5,$6,$7)',
          [tid, uid, h.weekday, hhmm(h.open_time), hhmm(h.close_time), hhmm(m.break_start), hhmm(m.break_end)]);
      }
      for (const cu of data.customers.filter((x) => x.slug === s.slug)) await q("INSERT INTO users(tenant_id,role,name,email,phone,password_hash) VALUES ($1,'Customer',$2,$3,$4,$5)", [tid, cu.name, cu.email, cu.phone, hash]);
    }
    await q('COMMIT');
  } catch (e) { await q('ROLLBACK'); throw e; } finally { await c.end(); }
}
module.exports = { seed, DEMO_PASSWORD };
if (require.main === module) {
  seed().then(() => console.log(`Seeded from data/demo-data.xlsx. Demo password: ${DEMO_PASSWORD}`)).catch((e) => { console.error(e); process.exit(1); });
}
