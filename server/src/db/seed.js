// Loads a data workbook (default: data/demo-data.xlsx) into PostgreSQL: plans, Super Owner, salons with
// branches, hours, services, staff, customers and a few sample bookings.
const bcrypt = require('bcryptjs');
const { Client } = require('pg');
const cfg = require('../config');
const { readWorkbook, FILE } = require('./demoData');

const DEMO_PASSWORD = process.env.DEMO_PASSWORD || '@12345678';
const hhmm = (v) => (v == null ? null : String(v).slice(0, 5));
const bool = (v) => v === true || String(v).toUpperCase() === 'TRUE';

async function seed({ url = cfg.adminDatabaseUrl, file = FILE, password = DEMO_PASSWORD } = {}) {
  const data = await readWorkbook(file);
  const c = new Client({ connectionString: url });
  await c.connect();
  const hash = bcrypt.hashSync(password, cfg.bcryptRounds);
  const q = (t, p) => c.query(t, p);
  try {
    await q('BEGIN');
    await q("SELECT set_config('app.role','platform',true)");
    const plans = {};
    for (const p of data.plans) {
      const features = typeof p.features === 'string' ? JSON.parse(p.features) : p.features;
      plans[p.name] = (await q('INSERT INTO saas_plans(name, monthly_price, max_barbers, features) VALUES ($1,$2,$3,$4) ON CONFLICT (name) DO UPDATE SET monthly_price=EXCLUDED.monthly_price, max_barbers=EXCLUDED.max_barbers, features=EXCLUDED.features RETURNING plan_id',
        [p.name, p.monthly_price, p.max_barbers, features])).rows[0].plan_id;
    }
    for (const a of data.admin || []) await q("INSERT INTO users(role,name,email,phone,password_hash) VALUES ('Admin',$1,$2,$3,$4) ON CONFLICT DO NOTHING", [a.name, a.email, a.phone, hash]);

    for (const s of data.salons) {
      const t = await q("INSERT INTO tenants(plan_id, salon_name, slug, status) VALUES ($1,$2,$3,'Active') ON CONFLICT (slug) DO NOTHING RETURNING tenant_id", [plans[s.plan], s.salon_name, s.slug]);
      if (!t.rowCount) continue;
      const tid = t.rows[0].tenant_id;
      await q('INSERT INTO tenant_settings(tenant_id,advance_required,advance_percent,cancel_window_hrs,slot_hold_min,no_show_policy) VALUES ($1,$2,$3,$4,$5,$6)', [tid, bool(s.advance_required), s.advance_percent, s.cancel_window_hrs, s.slot_hold_min, s.no_show_policy]);
      const branch = {};
      for (const b of data.branches.filter((x) => x.slug === s.slug)) branch[b.branch] = (await q('INSERT INTO branches(tenant_id,name,address,phone) VALUES ($1,$2,$3,$4) RETURNING branch_id', [tid, b.branch, b.address, b.phone])).rows[0].branch_id;
      const hours = data.hours.filter((h) => h.slug === s.slug);
      for (const h of hours) await q('INSERT INTO business_hours(tenant_id,branch_id,weekday,open_time,close_time,is_closed) VALUES ($1,$2,$3,$4,$5,$6)', [tid, branch[h.branch], h.weekday, hhmm(h.open_time), hhmm(h.close_time), bool(h.is_closed)]);
      const sid = {};
      for (const sv of data.services.filter((x) => x.slug === s.slug)) sid[sv.name] = (await q('INSERT INTO services(tenant_id,name,duration_min,price) VALUES ($1,$2,$3,$4) RETURNING service_id', [tid, sv.name, sv.duration_min, sv.price])).rows[0].service_id;
      let i = 0;
      for (const m of data.staff.filter((x) => x.slug === s.slug)) {
        i++;
        if (m.branch && !branch[m.branch]) throw new Error(`Unknown branch "${m.branch}" for ${m.name}`);
        const uid = (await q('INSERT INTO users(tenant_id,branch_id,role,name,email,phone,password_hash,device_user_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING user_id',
          [tid, m.branch ? branch[m.branch] : null, m.role, m.name, m.email, m.phone, hash, m.role === 'Owner' ? null : `${s.slug.toUpperCase()}-${i}`])).rows[0].user_id;
        if (m.role !== 'Barber') continue;
        const skills = m.skills === 'all' ? Object.keys(sid) : String(m.skills).split(',').map((x) => x.trim()).filter(Boolean);
        for (const n of skills) {
          if (!sid[n]) throw new Error(`Unknown service "${n}" for ${m.name}`);
          await q('INSERT INTO barber_services(tenant_id,barber_id,service_id) VALUES ($1,$2,$3)', [tid, uid, sid[n]]);
        }
        for (const h of hours.filter((x) => x.branch === m.branch && !bool(x.is_closed))) await q('INSERT INTO work_schedules(tenant_id,barber_id,weekday,start_time,end_time,break_start,break_end) VALUES ($1,$2,$3,$4,$5,$6,$7)',
          [tid, uid, h.weekday, hhmm(h.open_time), hhmm(h.close_time), hhmm(m.break_start), hhmm(m.break_end)]);
      }
      for (const cu of data.customers.filter((x) => x.slug === s.slug)) await q("INSERT INTO users(tenant_id,role,name,email,phone,password_hash) VALUES ($1,'Customer',$2,$3,$4,$5)", [tid, cu.name, cu.email, cu.phone, hash]);

      // sample bookings (optional sheet)
      for (const b of (data.bookings || []).filter((x) => x.slug === s.slug)) {
        const user = async (email) => (await q('SELECT user_id, branch_id FROM users WHERE tenant_id=$1 AND lower(email)=lower($2)', [tid, email])).rows[0];
        const cust = await user(b.customer), bar = await user(b.barber);
        const names = String(b.services).split(',').map((x) => x.trim());
        const items = (await q('SELECT service_id, price, duration_min FROM services WHERE tenant_id=$1 AND name = ANY($2::text[])', [tid, names])).rows;
        const dur = items.reduce((a, x) => a + x.duration_min, 0), total = items.reduce((a, x) => a + Number(x.price), 0);
        const ins = await q(`INSERT INTO bookings(tenant_id,branch_id,customer_id,barber_id,created_by,source,assign_mode,start_time,end_time,status,total_amount,advance_paid,policy_snapshot)
          VALUES ($1,$2,$3,$4,$3,$5,'manual',(((now() AT TIME ZONE 'Asia/Karachi')::date + $6::int) + $7::time) AT TIME ZONE 'Asia/Karachi',
                  (((now() AT TIME ZONE 'Asia/Karachi')::date + $6::int) + $7::time) AT TIME ZONE 'Asia/Karachi' + ($8 || ' minutes')::interval,$9,$10,$11,$12) RETURNING booking_id`,
          [tid, bar.branch_id, cust.user_id, bar.user_id, b.source, b.day_offset, hhmm(b.start), String(dur), b.status, total, b.status === 'Completed' ? 0 : b.paid,
           { advance_required: bool(s.advance_required), advance_percent: s.advance_percent, cancel_window_hrs: s.cancel_window_hrs, no_show_policy: s.no_show_policy, slot_hold_min: s.slot_hold_min }]);
        const bid = ins.rows[0].booking_id;
        for (const it of items) await q('INSERT INTO booking_items(tenant_id,booking_id,service_id,price) VALUES ($1,$2,$3,$4)', [tid, bid, it.service_id, it.price]);
        await q('INSERT INTO invoices(tenant_id,booking_id,subtotal,discount,total) VALUES ($1,$2,$3,0,$3)', [tid, bid, total]);
        if (Number(b.paid) > 0) await q("INSERT INTO payments(tenant_id,booking_id,amount,method,type,status,reference) VALUES ($1,$2,$3,$4,$5,'Paid','SEED')", [tid, bid, b.paid, b.method, b.status === 'Completed' ? 'final' : 'advance']);
      }
    }
    await q('COMMIT');
  } catch (e) { await q('ROLLBACK'); throw e; } finally { await c.end(); }
}
module.exports = { seed, DEMO_PASSWORD };
if (require.main === module) {
  seed().then(() => console.log(`Seeded from ${FILE}. Demo password: ${DEMO_PASSWORD}`)).catch((e) => { console.error(e); process.exit(1); });
}
