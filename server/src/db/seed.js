// Demo data from Appendix A of the report: two sample salons with different hours and policies.
const bcrypt = require('bcryptjs');
const { Client } = require('pg');
const cfg = require('../config');

const DEMO_PASSWORD = process.env.DEMO_PASSWORD || 'Password@123';

async function seed({ url = cfg.adminDatabaseUrl } = {}) {
  const c = new Client({ connectionString: url });
  await c.connect();
  const hash = bcrypt.hashSync(DEMO_PASSWORD, cfg.bcryptRounds);
  const q = (t, p) => c.query(t, p);
  try {
    await q('BEGIN');
    await q('SET LOCAL app.role = \'platform\'');
    const plans = {};
    const planRows = [
      ['Free', 0, 2, { advance_payment: false, email_notifications: false, feedback: false, attendance: false, memberships: false, reports: false, sms: false }],
      ['Basic', 3000, 6, { advance_payment: true, email_notifications: true, feedback: true, attendance: false, memberships: false, reports: false, sms: false }],
      ['Premium', 7000, 9999, { advance_payment: true, email_notifications: true, feedback: true, attendance: true, memberships: true, reports: true, sms: true }],
    ];
    for (const [name, price, max, f] of planRows) {
      const r = await q('INSERT INTO saas_plans(name, monthly_price, max_barbers, features) VALUES ($1,$2,$3,$4) ON CONFLICT (name) DO UPDATE SET monthly_price=EXCLUDED.monthly_price, max_barbers=EXCLUDED.max_barbers, features=EXCLUDED.features RETURNING plan_id', [name, price, max, f]);
      plans[name] = r.rows[0].plan_id;
    }
    await q("INSERT INTO users(role,name,email,phone,password_hash) VALUES ('Admin','Platform Admin','admin@groomslot.test','0300-0000000',$1) ON CONFLICT DO NOTHING", [hash]);

    const salons = [
      { slug: 'salon-a', name: 'Salon A', plan: 'Premium', s: [true, 30, 2, 10, 'advance_kept'],
        hours: (d) => [d, '10:00', '21:00', false],
        services: [['Haircut', 30, 800], ['Beard trim', 20, 400], ['Facial', 45, 1500], ['Hair colour', 60, 2500], ['Groom package', 120, 6000]],
        staff: [['Owner', 'Owner A', 'owner.a@salon-a.test', '0301-1000001'], ['Receptionist', 'Sana', 'sana@salon-a.test', '0301-1000002'],
          ['Barber', 'Ali', 'ali@salon-a.test', '0301-1000003', 'all'], ['Barber', 'Bilal', 'bilal@salon-a.test', '0301-1000004', ['Haircut', 'Beard trim', 'Facial']],
          ['Barber', 'Hamza', 'hamza@salon-a.test', '0301-1000005', ['Haircut', 'Beard trim', 'Hair colour']]] },
      { slug: 'salon-b', name: 'Salon B', plan: 'Basic', s: [false, 30, 4, 15, 'warning_only'],
        hours: (d) => (d === 0 ? [d, null, null, true] : [d, '11:00', '20:00', false]),
        services: [['Haircut', 30, 700], ['Beard trim', 20, 350], ['Facial', 45, 1300], ['Hair colour', 60, 2200], ['Groom package', 120, 5000]],
        staff: [['Owner', 'Owner B', 'owner.b@salon-b.test', '0302-2000001'], ['Barber', 'Imran', 'imran@salon-b.test', '0302-2000002', 'all']] },
    ];
    for (const s of salons) {
      const t = await q("INSERT INTO tenants(plan_id, salon_name, slug, status) VALUES ($1,$2,$3,'Active') ON CONFLICT (slug) DO NOTHING RETURNING tenant_id", [plans[s.plan], s.name, s.slug]);
      if (!t.rowCount) continue;
      const tid = t.rows[0].tenant_id;
      await q('INSERT INTO tenant_settings VALUES ($1,$2,$3,$4,$5,$6)', [tid, ...s.s]);
      for (let d = 0; d < 7; d++) { const [wd, o, cl, closed] = s.hours(d); await q('INSERT INTO business_hours(tenant_id,weekday,open_time,close_time,is_closed) VALUES ($1,$2,$3,$4,$5)', [tid, wd, o, cl, closed]); }
      const sid = {};
      for (const [n, dur, price] of s.services) { const r = await q('INSERT INTO services(tenant_id,name,duration_min,price) VALUES ($1,$2,$3,$4) RETURNING service_id', [tid, n, dur, price]); sid[n] = r.rows[0].service_id; }
      let i = 0;
      for (const [role, name, email, phone, skills] of s.staff) {
        i++;
        const u = await q('INSERT INTO users(tenant_id,role,name,email,phone,password_hash,device_user_id) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING user_id', [tid, role, name, email, phone, hash, role === 'Owner' ? null : `${s.slug.toUpperCase()}-${i}`]);
        const uid = u.rows[0].user_id;
        if (role === 'Barber') {
          const list = skills === 'all' ? Object.keys(sid) : skills;
          for (const n of list) await q('INSERT INTO barber_services(tenant_id,barber_id,service_id) VALUES ($1,$2,$3)', [tid, uid, sid[n]]);
          for (let d = 0; d < 7; d++) {
            const [, o, cl, closed] = s.hours(d);
            if (closed) continue;
            await q('INSERT INTO work_schedules(tenant_id,barber_id,weekday,start_time,end_time,break_start,break_end) VALUES ($1,$2,$3,$4,$5,$6,$7)', [tid, uid, d, o, cl, '14:00', '14:30']);
          }
        }
      }
      for (const [n, em, ph] of [['Customer A', 'customer.a@example.test', '0333-0000001'], ['Customer B', 'customer.b@example.test', '0333-0000002']]) {
        await q("INSERT INTO users(tenant_id,role,name,email,phone,password_hash) VALUES ($1,'Customer',$2,$3,$4,$5)", [tid, n, `${s.slug}.${em}`, `${ph}-${tid}`.slice(0, 20), hash]);
      }
    }
    await q('COMMIT');
  } catch (e) { await q('ROLLBACK'); throw e; } finally { await c.end(); }
}
module.exports = { seed, DEMO_PASSWORD };
if (require.main === module) {
  seed().then(() => console.log(`Seeded. Demo password: ${DEMO_PASSWORD}`)).catch((e) => { console.error(e); process.exit(1); });
}
