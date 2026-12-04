// Public salon registration (FR-PLT-01) and the Platform Admin console (FR-PLT-02, 03, 05)
const pub = require('express').Router();
const admin = require('express').Router();
const bcrypt = require('bcryptjs');
const { z } = require('zod');
const cfg = require('../../config');
const defaults = require('../../db/defaults');
const { withPlatform } = require('../../db/pool');
const { requireAuth, requireRole } = require('../../middleware/auth');
const { bad, notFound, conflict } = require('../../errors');

const reserved = ['www', 'admin', 'api', 'app', 'platform', 'groomslot', 'mail', 'support'];


// Everything a new active salon needs: settings, first branch with opening hours, starter services (SAS-05)
async function provision(c, id) {
  const s = defaults.settings;
  await c.query('INSERT INTO tenant_settings(tenant_id,advance_required,advance_percent,cancel_window_hrs,slot_hold_min,no_show_policy) VALUES ($1,$2,$3,$4,$5,$6)', [id, s.advance_required, s.advance_percent, s.cancel_window_hrs, s.slot_hold_min, s.no_show_policy]);
  const br = (await c.query("INSERT INTO branches(tenant_id,name) VALUES ($1,'Main Branch') RETURNING branch_id", [id])).rows[0].branch_id;
  for (const h of defaults.hours) await c.query('INSERT INTO business_hours(tenant_id,branch_id,weekday,open_time,close_time,is_closed) VALUES ($1,$2,$3,$4,$5,$6)', [id, br, h.weekday, h.is_closed ? null : h.open_time, h.is_closed ? null : h.close_time, h.is_closed]);
  for (const sv of defaults.services) await c.query('INSERT INTO services(tenant_id,name,duration_min,price,is_standard) VALUES ($1,$2,$3,$4,$5)', [id, sv.name, sv.duration_min, sv.price, sv.is_standard]);
  await require('../memberships/plans').seedPlans(c, id);
}

pub.post('/register', async (req, res, next) => {
  try {
    const b = z.object({
      salon_name: z.string().trim().min(2).max(120),
      slug: z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9-]{1,58}[a-z0-9]$/, 'Use 3 to 60 letters, numbers or hyphens.'),
      owner: z.object({ name: z.string().trim().min(2).max(100), email: z.string().trim().email().max(120), phone: z.string().trim().min(7).max(20), password: z.string().min(8).max(72) }),
    }).parse(req.body);
    if (reserved.includes(b.slug)) throw bad('That salon address is reserved. Please choose another.');
    const hash = await bcrypt.hash(b.owner.password, cfg.bcryptRounds);
    const out = await withPlatform(async (c) => {
      if ((await c.query('SELECT 1 FROM tenants WHERE slug=$1', [b.slug])).rowCount) throw conflict('That salon address is already taken.');
      const plan = (await c.query("SELECT plan_id FROM saas_plans WHERE name='Free'")).rows[0];
      const t = (await c.query("INSERT INTO tenants(plan_id, salon_name, slug, status) VALUES ($1,$2,$3,'Pending') RETURNING tenant_id, slug, status", [plan.plan_id, b.salon_name, b.slug])).rows[0];
      await c.query("INSERT INTO users(tenant_id, role, name, email, phone, password_hash) VALUES ($1,'Owner',$2,$3,$4,$5)", [t.tenant_id, b.owner.name, b.owner.email, b.owner.phone, hash]);
      return t;
    });
    res.status(201).json({ message: 'Registration received. The platform will review your salon shortly.', salon: out });
  } catch (e) { next(e); }
});

admin.use(requireAuth, requireRole('Admin'));

admin.get('/salons', async (req, res, next) => {
  try {
    const r = await req.db((c) => c.query(`SELECT t.tenant_id, t.salon_name, t.slug, t.status, t.created_at, p.name AS plan,
        (SELECT count(*) FROM branches x WHERE x.tenant_id=t.tenant_id AND x.is_active)::int AS branches,
        (SELECT count(*) FROM users u WHERE u.tenant_id=t.tenant_id AND u.role='Barber' AND u.status='Active')::int AS barbers,
        (SELECT count(*) FROM users u WHERE u.tenant_id=t.tenant_id AND u.role='Receptionist' AND u.status='Active')::int AS receptionists,
        (SELECT count(*) FROM users u WHERE u.tenant_id=t.tenant_id AND u.role='Customer')::int AS customers,
        (SELECT count(*) FROM bookings b WHERE b.tenant_id=t.tenant_id)::int AS bookings,
        (SELECT o.name FROM users o WHERE o.tenant_id=t.tenant_id AND o.role='Owner' ORDER BY o.user_id LIMIT 1) AS owner_name,
        (SELECT o.email FROM users o WHERE o.tenant_id=t.tenant_id AND o.role='Owner' ORDER BY o.user_id LIMIT 1) AS owner_email
      FROM tenants t JOIN saas_plans p USING (plan_id) WHERE t.status <> 'Removed' ORDER BY t.tenant_id`));
    res.json({ salons: r.rows });
  } catch (e) { next(e); }
});

// The Super Owner adds a salon directly: salon, owner login and defaults in one step
admin.post('/salons', async (req, res, next) => {
  try {
    const b = z.object({
      salon_name: z.string().trim().min(2).max(120),
      slug: z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9-]{1,58}[a-z0-9]$/, 'Use 3 to 60 letters, numbers or hyphens.'),
      plan_id: z.number().int().positive().optional(),
      owner: z.object({ name: z.string().trim().min(2).max(100), email: z.string().trim().email().max(120), phone: z.string().trim().min(7).max(20), password: z.string().min(8).max(72) }),
    }).parse(req.body);
    if (reserved.includes(b.slug)) throw bad('That salon address is reserved. Please choose another.');
    const hash = await bcrypt.hash(b.owner.password, cfg.bcryptRounds);
    const out = await req.db(async (c) => {
      if ((await c.query('SELECT 1 FROM tenants WHERE slug=$1', [b.slug])).rowCount) throw conflict('That salon address is already taken.');
      const plan = b.plan_id ? (await c.query('SELECT plan_id FROM saas_plans WHERE plan_id=$1', [b.plan_id])).rows[0] : (await c.query("SELECT plan_id FROM saas_plans WHERE name='Free'")).rows[0];
      if (!plan) throw notFound('Plan not found.');
      const t = (await c.query("INSERT INTO tenants(plan_id, salon_name, slug, status) VALUES ($1,$2,$3,'Active') RETURNING tenant_id, slug, salon_name, status", [plan.plan_id, b.salon_name, b.slug])).rows[0];
      await provision(c, t.tenant_id);
      await c.query("INSERT INTO users(tenant_id, role, name, email, phone, password_hash) VALUES ($1,'Owner',$2,$3,$4,$5)", [t.tenant_id, b.owner.name, b.owner.email, b.owner.phone, hash]);
      return t;
    });
    res.status(201).json({ salon: out });
  } catch (e) { next(e); }
});

// Removing a salon is a soft delete (status Removed): its data stays for audit, but nobody can log in or book
admin.delete('/salons/:id', async (req, res, next) => {
  try {
    const id = z.coerce.number().int().positive().parse(req.params.id);
    const r = await req.db((c) => c.query("UPDATE tenants SET status='Removed' WHERE tenant_id=$1 AND status <> 'Removed' RETURNING tenant_id, slug, status", [id]));
    if (!r.rowCount) throw notFound('Salon not found.');
    res.json({ salon: r.rows[0] });
  } catch (e) { next(e); }
});

// Platform statistics for the Super Owner dashboard (FR-PLT-05)
admin.get('/stats', async (req, res, next) => {
  try {
    const out = await req.db(async (c) => {
      const one = async (sql) => (await c.query(sql)).rows[0];
      const totals = await one(`SELECT
        (SELECT count(*) FROM tenants WHERE status='Active')::int AS active_salons,
        (SELECT count(*) FROM tenants WHERE status='Pending')::int AS pending_salons,
        (SELECT count(*) FROM tenants WHERE status='Suspended')::int AS suspended_salons,
        (SELECT count(*) FROM branches b JOIN tenants t USING (tenant_id) WHERE b.is_active AND t.status<>'Removed')::int AS branches,
        (SELECT count(*) FROM users u JOIN tenants t USING (tenant_id) WHERE u.role IN ('Receptionist','Barber') AND u.status='Active' AND t.status<>'Removed')::int AS staff,
        (SELECT count(*) FROM users u JOIN tenants t USING (tenant_id) WHERE u.role='Customer' AND t.status<>'Removed')::int AS customers,
        (SELECT count(*) FROM bookings b JOIN tenants t USING (tenant_id) WHERE t.status<>'Removed')::int AS bookings,
        (SELECT COALESCE(sum(CASE WHEN p.type='refund' THEN -p.amount ELSE p.amount END),0) FROM payments p JOIN tenants t USING (tenant_id) WHERE p.status='Paid' AND t.status<>'Removed')::float AS revenue,
        (SELECT COALESCE(sum(p.monthly_price),0) FROM saas_plans p JOIN tenants t USING (plan_id) WHERE t.status='Active')::float AS subscription_mrr`);
      const byStatus = (await c.query("SELECT b.status, count(*)::int AS n FROM bookings b JOIN tenants t USING (tenant_id) WHERE t.status<>'Removed' GROUP BY b.status ORDER BY b.status")).rows;
      const perSalon = (await c.query(`SELECT t.tenant_id, t.salon_name, t.slug, t.status, p.name AS plan,
          (SELECT count(*) FROM bookings b WHERE b.tenant_id=t.tenant_id)::int AS bookings,
          (SELECT count(*) FROM bookings b WHERE b.tenant_id=t.tenant_id AND b.status='Completed')::int AS completed,
          (SELECT COALESCE(sum(CASE WHEN pay.type='refund' THEN -pay.amount ELSE pay.amount END),0) FROM payments pay WHERE pay.tenant_id=t.tenant_id AND pay.status='Paid')::float AS revenue
        FROM tenants t JOIN saas_plans p USING (plan_id) WHERE t.status<>'Removed' ORDER BY t.tenant_id`)).rows;
      return { totals, bookings_by_status: byStatus, salons: perSalon };
    });
    res.json(out);
  } catch (e) { next(e); }
});

// Approval creates default settings, hours and sample services automatically (SAS-05)
admin.post('/salons/:id/approve', async (req, res, next) => {
  try {
    const id = z.coerce.number().int().positive().parse(req.params.id);
    const out = await req.db(async (c) => {
      const t = (await c.query('SELECT * FROM tenants WHERE tenant_id=$1 FOR UPDATE', [id])).rows[0];
      if (!t) throw notFound('Salon not found.');
      if (t.status !== 'Pending') throw conflict('Only a pending salon can be approved.');
      await provision(c, id);
      return (await c.query("UPDATE tenants SET status='Active' WHERE tenant_id=$1 RETURNING tenant_id, slug, status", [id])).rows[0];
    });
    res.json({ salon: out });
  } catch (e) { next(e); }
});

const setStatus = (from, to) => async (req, res, next) => {
  try {
    const id = z.coerce.number().int().positive().parse(req.params.id);
    const r = await req.db((c) => c.query('UPDATE tenants SET status=$2 WHERE tenant_id=$1 AND status=$3 RETURNING tenant_id, slug, status', [id, to, from]));
    if (!r.rowCount) throw conflict(`Salon must be ${from} to become ${to}.`);
    res.json({ salon: r.rows[0] });
  } catch (e) { next(e); }
};
admin.post('/salons/:id/suspend', setStatus('Active', 'Suspended'));
admin.post('/salons/:id/reactivate', setStatus('Suspended', 'Active'));

admin.get('/plans', async (req, res, next) => {
  try { res.json({ plans: (await req.db((c) => c.query('SELECT * FROM saas_plans ORDER BY monthly_price'))).rows }); } catch (e) { next(e); }
});
const planBody = z.object({ name: z.string().trim().min(2).max(30), monthly_price: z.number().min(0), max_barbers: z.number().int().min(1), features: z.record(z.boolean()).default({}) });
admin.post('/plans', async (req, res, next) => {
  try {
    const b = planBody.parse(req.body);
    const r = await req.db((c) => c.query('INSERT INTO saas_plans(name, monthly_price, max_barbers, features) VALUES ($1,$2,$3,$4) RETURNING *', [b.name, b.monthly_price, b.max_barbers, b.features]));
    res.status(201).json({ plan: r.rows[0] });
  } catch (e) { next(e); }
});
admin.patch('/plans/:id', async (req, res, next) => {
  try {
    const b = planBody.partial().parse(req.body);
    const id = z.coerce.number().int().parse(req.params.id);
    const r = await req.db((c) => c.query('UPDATE saas_plans SET name=COALESCE($2,name), monthly_price=COALESCE($3,monthly_price), max_barbers=COALESCE($4,max_barbers), features=COALESCE($5,features) WHERE plan_id=$1 RETURNING *', [id, b.name, b.monthly_price, b.max_barbers, b.features]));
    if (!r.rowCount) throw notFound('Plan not found.');
    res.json({ plan: r.rows[0] });
  } catch (e) { next(e); }
});
// Downgrades are refused while the salon has more barbers than the new plan allows (Chapter 9 rules)
admin.patch('/salons/:id/plan', async (req, res, next) => {
  try {
    const id = z.coerce.number().int().parse(req.params.id);
    const { plan_id } = z.object({ plan_id: z.number().int() }).parse(req.body);
    const out = await req.db(async (c) => {
      const plan = (await c.query('SELECT * FROM saas_plans WHERE plan_id=$1', [plan_id])).rows[0];
      if (!plan) throw notFound('Plan not found.');
      const n = (await c.query("SELECT count(*)::int AS n FROM users WHERE tenant_id=$1 AND role='Barber' AND status='Active'", [id])).rows[0].n;
      if (n > plan.max_barbers) throw conflict(`This salon has ${n} active barbers; the ${plan.name} plan allows ${plan.max_barbers}. Deactivate some first.`);
      const r = await c.query('UPDATE tenants SET plan_id=$2 WHERE tenant_id=$1 RETURNING tenant_id, plan_id', [id, plan_id]);
      if (!r.rowCount) throw notFound('Salon not found.');
      return r.rows[0];
    });
    res.json({ salon: out });
  } catch (e) { next(e); }
});
module.exports = { pub, admin };
