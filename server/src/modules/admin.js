// Super Admin console: tenants, plans, platform statistics (UI-12)
const express = require('express');
const bcrypt = require('bcryptjs');
const cfg = require('../config');
const { bad, notFound, conflict } = require('../errors');
const { withPlatform } = require('../db/pool');
const { anyAuth, needSuper } = require('../middleware/context');
const { z, uuid } = require('../lib/util');
const r = express.Router();
r.use(...anyAuth, needSuper);

const PAID = `p.kind <> 'refund' AND p.status IN ('succeeded','refunded','partially_refunded')`;
function lastMonths(n) {
  const out = []; const d = new Date(Date.now() + 5 * 3600e3);
  for (let i = n - 1; i >= 0; i--) { const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - i, 1)); out.push(x.toISOString().slice(0, 7)); }
  return out;
}
r.get('/stats', async (req, res) => {
  const months = lastMonths(Math.min(12, Math.max(3, Number(req.query.months) || 6)));
  res.json(await withPlatform(async (c) => {
    const one = async (sql) => (await c.query(sql)).rows[0];
    const [tenants, totals, mrr, byPlan, perDay, salons, branches, bk, pay, signups] = await Promise.all([
      one(`SELECT count(*) AS total, count(*) FILTER (WHERE status = 'active') AS active, count(*) FILTER (WHERE status = 'suspended') AS suspended, count(*) FILTER (WHERE status = 'trial') AS trial FROM tenants`),
      one(`SELECT (SELECT count(*) FROM branches) AS branches, (SELECT count(*) FROM staff_profiles WHERE status <> 'deactivated') AS staff, (SELECT count(*) FROM customers) AS customers,
                  (SELECT count(*) FROM bookings) AS bookings, (SELECT count(*) FROM bookings WHERE start_at > now() - interval '30 days' AND status = 'completed') AS completed_30d,
                  (SELECT COALESCE(sum(p.amount_pkr) FILTER (WHERE ${PAID}),0) - COALESCE(sum(p.amount_pkr) FILTER (WHERE p.kind = 'refund' AND p.status = 'succeeded'),0) FROM payments p) AS gmv_pkr`),
      one(`SELECT COALESCE(sum(CASE WHEN s.billing_cycle = 'yearly' THEN s.price_snapshot_pkr / 12 ELSE s.price_snapshot_pkr END),0) AS v FROM tenant_subscriptions s JOIN tenants t ON t.id = s.tenant_id WHERE s.status IN ('active','over_limit') AND t.status IN ('active','trial')`),
      c.query(`SELECT p.name, p.code, count(t.id) AS tenants FROM saas_plans p LEFT JOIN tenants t ON t.plan_id = p.id GROUP BY p.id HAVING count(t.id) > 0 OR p.status = 'active' ORDER BY p.monthly_price_pkr`),
      c.query(`SELECT (start_at AT TIME ZONE 'Asia/Karachi')::date AS day, count(*) AS bookings FROM bookings WHERE start_at > now() - interval '14 days' AND start_at < now() + interval '1 day' AND status NOT IN ('cancelled','rejected') GROUP BY 1 ORDER BY 1`),
      c.query(`SELECT t.id, t.name, t.slug, t.city, t.status, t.created_at, p.name AS plan, p.code AS plan_code, p.monthly_price_pkr, p.branch_limit, p.staff_per_branch_limit,
                      (SELECT count(*) FROM staff_profiles s WHERE s.tenant_id = t.id AND s.status <> 'deactivated') AS staff,
                      (SELECT count(*) FROM customers x WHERE x.tenant_id = t.id) AS customers,
                      (SELECT u.full_name FROM tenant_memberships m JOIN users u ON u.id = m.user_id WHERE m.tenant_id = t.id AND m.is_owner LIMIT 1) AS owner,
                      (SELECT u.email FROM tenant_memberships m JOIN users u ON u.id = m.user_id WHERE m.tenant_id = t.id AND m.is_owner LIMIT 1) AS owner_email
                 FROM tenants t JOIN saas_plans p ON p.id = t.plan_id ORDER BY p.monthly_price_pkr DESC, t.created_at`),
      c.query(`SELECT tenant_id, branch_code, name, status FROM branches ORDER BY branch_code`),
      c.query(`SELECT tenant_id, to_char(start_at AT TIME ZONE 'Asia/Karachi', 'YYYY-MM') AS month, count(*) FILTER (WHERE status NOT IN ('cancelled','rejected')) AS bookings, count(*) FILTER (WHERE status = 'completed') AS completed
                 FROM bookings WHERE start_at >= $1::timestamptz GROUP BY 1, 2`, [months[0] + '-01T00:00:00+05:00']),
      c.query(`SELECT p.tenant_id, to_char(p.created_at AT TIME ZONE 'Asia/Karachi', 'YYYY-MM') AS month,
                      COALESCE(sum(p.amount_pkr) FILTER (WHERE ${PAID}),0) - COALESCE(sum(p.amount_pkr) FILTER (WHERE p.kind = 'refund' AND p.status = 'succeeded'),0) AS revenue
                 FROM payments p WHERE p.created_at >= $1::timestamptz GROUP BY 1, 2`, [months[0] + '-01T00:00:00+05:00']),
      c.query(`SELECT count(*)::int AS n FROM tenants WHERE created_at > now() - interval '30 days'`),
    ]);
    const key = (t, m) => t + '|' + m;
    const bm = new Map(bk.rows.map((x) => [key(x.tenant_id, x.month), x])); const pm = new Map(pay.rows.map((x) => [key(x.tenant_id, x.month), x]));
    const list = salons.rows.map((t) => ({
      ...t, branches: branches.rows.filter((b) => b.tenant_id === t.id).map(({ branch_code, name, status }) => ({ branch_code, name, status })),
      months: months.map((m) => ({ month: m, bookings: Number(bm.get(key(t.id, m))?.bookings || 0), completed: Number(bm.get(key(t.id, m))?.completed || 0), revenue: Number(pm.get(key(t.id, m))?.revenue || 0) })),
    }));
    const monthly = months.map((m, i) => ({ month: m, bookings: list.reduce((a, t) => a + t.months[i].bookings, 0), revenue: list.reduce((a, t) => a + t.months[i].revenue, 0) }));
    return { tenants, totals, mrr_pkr: mrr.v, by_plan: byPlan.rows, bookings_per_day: perDay.rows, months, monthly, salons: list, new_salons_30d: signups.rows[0].n };
  }));
});

r.get('/tenants', async (_req, res) => {
  res.json((await withPlatform((c) => c.query(
    `SELECT t.id, t.name, t.slug, t.city, t.status, t.created_at, p.name AS plan, p.code AS plan_code, p.branch_limit, p.staff_per_branch_limit,
            (SELECT count(*) FROM branches b WHERE b.tenant_id = t.id AND b.status = 'active') AS branches,
            (SELECT count(*) FROM staff_profiles s WHERE s.tenant_id = t.id AND s.status <> 'deactivated') AS staff,
            (SELECT count(*) FROM customers x WHERE x.tenant_id = t.id) AS customers,
            (SELECT count(*) FROM bookings k WHERE k.tenant_id = t.id AND k.start_at > now() - interval '30 days') AS bookings_30d,
            (SELECT u.full_name FROM tenant_memberships m JOIN users u ON u.id = m.user_id WHERE m.tenant_id = t.id AND m.is_owner LIMIT 1) AS owner,
            (SELECT u.email FROM tenant_memberships m JOIN users u ON u.id = m.user_id WHERE m.tenant_id = t.id AND m.is_owner LIMIT 1) AS owner_email
       FROM tenants t JOIN saas_plans p ON p.id = t.plan_id ORDER BY t.name`))).rows);
});

r.get('/tenants/:id', async (req, res) => {
  const id = uuid.parse(req.params.id);
  res.json(await withPlatform(async (c) => {
    const t = (await c.query(`SELECT t.*, p.name AS plan, p.code AS plan_code FROM tenants t JOIN saas_plans p ON p.id = t.plan_id WHERE t.id = $1`, [id])).rows[0];
    if (!t) throw notFound('Salon not found.');
    const [br, subs, aud] = await Promise.all([
      c.query(`SELECT b.id, b.branch_code, b.name, b.city, b.status, (SELECT count(*) FROM staff_branches sb WHERE sb.branch_id = b.id) AS staff FROM branches b WHERE b.tenant_id = $1 ORDER BY b.branch_code`, [id]),
      c.query(`SELECT s.billing_cycle, s.price_snapshot_pkr, s.starts_on, s.ends_on, s.status, p.name AS plan FROM tenant_subscriptions s JOIN saas_plans p ON p.id = s.plan_id WHERE s.tenant_id = $1 ORDER BY s.starts_on DESC`, [id]),
      c.query(`SELECT a.action, a.created_at, u.full_name AS actor FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_id WHERE a.tenant_id = $1 ORDER BY a.created_at DESC LIMIT 15`, [id]),
    ]);
    return { ...t, branches: br.rows, subscriptions: subs.rows, audit: aud.rows };
  }));
});

r.patch('/tenants/:id', async (req, res) => {
  const id = uuid.parse(req.params.id);
  const b = z.object({ status: z.enum(['trial', 'active', 'suspended', 'cancelled']).optional(), plan_code: z.string().min(2).max(20).optional() }).parse(req.body);
  res.json(await withPlatform(async (c) => {
    const t = (await c.query('SELECT * FROM tenants WHERE id = $1', [id])).rows[0];
    if (!t) throw notFound('Salon not found.');
    if (b.plan_code) {
      const plan = (await c.query(`SELECT * FROM saas_plans WHERE code = $1 AND status = 'active'`, [b.plan_code])).rows[0];
      if (!plan) throw notFound('Plan not found.');
      const brs = (await c.query(`SELECT count(*)::int n, max((SELECT count(*) FROM staff_branches sb WHERE sb.branch_id = b.id))::int m FROM branches b WHERE tenant_id = $1 AND status = 'active'`, [id])).rows[0];
      if (brs.n > plan.branch_limit || brs.m > plan.staff_per_branch_limit) throw conflict(`This salon exceeds the ${plan.name} plan limits.`, { code: 'OVER_LIMIT' });
      await c.query(`UPDATE tenant_subscriptions SET status = 'cancelled', ends_on = current_date WHERE tenant_id = $1 AND status = 'active'`, [id]);
      await c.query(`INSERT INTO tenant_subscriptions(tenant_id, plan_id, billing_cycle, price_snapshot_pkr, starts_on, ends_on, status) VALUES ($1,$2,'monthly',$3,current_date,current_date + 30,'active')`, [id, plan.id, plan.monthly_price_pkr]);
      await c.query('UPDATE tenants SET plan_id = $2 WHERE id = $1', [id, plan.id]);
    }
    if (b.status) await c.query('UPDATE tenants SET status = $2 WHERE id = $1', [id, b.status]);
    await c.query('INSERT INTO audit_logs(tenant_id, actor_id, action, target_type, target_id, metadata) VALUES ($1,$2,$3,$4,$5,$6)', [id, req.user.id, 'tenant.' + (b.status ? 'status' : 'plan'), 'tenant', id, b]);
    return { id, ok: true };
  }));
});

// Onboard a new salon with its owner and first branch
r.post('/tenants', async (req, res) => {
  const b = z.object({ name: z.string().min(2).max(160), slug: z.string().regex(/^[a-z0-9][a-z0-9-]{1,58}[a-z0-9]$/), city: z.string().max(80).optional(), plan_code: z.string().min(2).max(20).default('free'),
    owner: z.object({ full_name: z.string().min(2), email: z.string().email(), password: z.string().min(8).max(72) }), branch_name: z.string().min(2).max(120).optional() }).parse(req.body);
  const hash = await bcrypt.hash(b.owner.password, cfg.bcryptRounds);
  res.status(201).json(await withPlatform(async (c) => {
    if ((await c.query('SELECT 1 FROM users WHERE lower(email) = lower($1)', [b.owner.email])).rowCount) throw conflict('Owner email already exists.');
    const plan = (await c.query(`SELECT * FROM saas_plans WHERE code = $1 AND status = 'active'`, [b.plan_code])).rows[0];
    if (!plan) throw notFound('Plan not found.');
    if ((await c.query('SELECT 1 FROM tenants WHERE slug = $1', [b.slug])).rowCount) throw conflict('That salon address (slug) is already taken.');
    const t = (await c.query(`INSERT INTO tenants(plan_id, name, slug, status, city, contact_email) VALUES ($1,$2,$3,'active',$4,$5) RETURNING id`, [plan.id, b.name, b.slug, b.city || null, b.owner.email])).rows[0];
    await c.query(`INSERT INTO tenant_subscriptions(tenant_id, plan_id, billing_cycle, price_snapshot_pkr, starts_on, ends_on, status) VALUES ($1,$2,'monthly',$3,current_date,current_date + 30,'active')`, [t.id, plan.id, plan.monthly_price_pkr]);
    const u = (await c.query('INSERT INTO users(email, password_hash, full_name) VALUES ($1,$2,$3) RETURNING id', [b.owner.email, hash, b.owner.full_name])).rows[0];
    await c.query('INSERT INTO tenant_memberships(tenant_id, user_id, is_owner) VALUES ($1,$2,true)', [t.id, u.id]);
    const role = (await c.query(`SELECT id FROM roles WHERE code = 'owner' AND tenant_id IS NULL`)).rows[0];
    await c.query('INSERT INTO user_role_assignments(tenant_id, user_id, role_id, assigned_by) VALUES ($1,$2,$3,$4)', [t.id, u.id, role.id, req.user.id]);
    const code = b.slug.slice(0, 3).toUpperCase() + '-01';
    const br = (await c.query('INSERT INTO branches(tenant_id, branch_code, name, city) VALUES ($1,$2,$3,$4) RETURNING id', [t.id, code, b.branch_name || b.name + ' Main', b.city || null])).rows[0];
    for (let d = 0; d < 7; d++) await c.query('INSERT INTO branch_hours(tenant_id, branch_id, weekday, open_time, close_time, is_closed) VALUES ($1,$2,$3,$4,$5,false)', [t.id, br.id, d, '11:00', '21:00']);
    await c.query(`INSERT INTO branch_policies(tenant_id, branch_id, cancel_window_hrs, advance_required, advance_percent, buffer_min, booking_horizon_days, slot_hold_min, no_show_policy) VALUES ($1,$2,2,false,0,0,30,10,'warning_only')`, [t.id, br.id]);
    await c.query('INSERT INTO audit_logs(tenant_id, actor_id, action, target_type, target_id, metadata) VALUES ($1,$2,$3,$4,$5,$6)', [t.id, req.user.id, 'tenant.created', 'tenant', t.id, { plan: b.plan_code }]);
    return { id: t.id, slug: b.slug };
  }));
});

r.get('/plans', async (_req, res) => res.json((await withPlatform((c) => c.query(`SELECT p.*, (SELECT count(*) FROM tenants t WHERE t.plan_id = p.id) AS tenants FROM saas_plans p WHERE p.status = 'active' ORDER BY monthly_price_pkr`))).rows));
const featSchema = z.object({
  custom_roles: z.enum(['basic', 'tenant', 'advanced']).default('basic'), membership: z.enum(['basic', 'standard', 'custom']).default('basic'),
  audit: z.enum(['own', 'expanded', 'advanced']).default('own'), export: z.boolean().default(false), multi_branch_reports: z.boolean().default(false),
  support: z.enum(['standard', 'priority']).default('standard'),
});
r.put('/plans/:code', async (req, res) => {
  const b = z.object({ name: z.string().min(2).max(40).optional(), monthly_price_pkr: z.number().min(0), branch_limit: z.number().int().min(1).max(100), staff_per_branch_limit: z.number().int().min(1).max(500), features: featSchema.partial().optional() }).parse(req.body);
  const n = await withPlatform((c) => c.query(`UPDATE saas_plans SET monthly_price_pkr = $2, branch_limit = $3, staff_per_branch_limit = $4, name = COALESCE($5, name), features = features || $6::jsonb WHERE code = $1`,
    [req.params.code, b.monthly_price_pkr, b.branch_limit, b.staff_per_branch_limit, b.name || null, JSON.stringify(b.features || {})]));
  if (!n.rowCount) throw notFound('Plan not found.');
  res.json({ ok: true });
});
// Custom subscription for one salon or any negotiated deal: own price, limits and feature tiers
r.post('/plans', async (req, res) => {
  const b = z.object({ name: z.string().min(2).max(40), code: z.string().regex(/^[a-z0-9][a-z0-9-]{1,18}$/).optional(), monthly_price_pkr: z.number().min(0), branch_limit: z.number().int().min(1).max(100), staff_per_branch_limit: z.number().int().min(1).max(500), features: featSchema.partial().default({}) }).parse(req.body);
  const code = b.code || (b.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 14) + '-' + Math.random().toString(36).slice(2, 5));
  res.status(201).json(await withPlatform(async (c) => {
    if ((await c.query('SELECT 1 FROM saas_plans WHERE code = $1', [code])).rowCount) throw conflict('A plan with this code already exists.');
    const f = featSchema.parse({ ...b.features });
    const row = (await c.query('INSERT INTO saas_plans(code, name, monthly_price_pkr, branch_limit, staff_per_branch_limit, features) VALUES ($1,$2,$3,$4,$5,$6) RETURNING code, name', [code, b.name, b.monthly_price_pkr, b.branch_limit, b.staff_per_branch_limit, JSON.stringify({ ...f, custom: true })])).rows[0];
    await c.query('INSERT INTO audit_logs(actor_id, action, target_type, metadata) VALUES ($1,$2,$3,$4)', [req.user.id, 'plan.created', 'plan', { code, price: b.monthly_price_pkr }]);
    return row;
  }));
});
r.get('/audit', async (_req, res) => res.json((await withPlatform((c) => c.query(`SELECT a.id, a.action, a.target_type, a.metadata, a.created_at, u.full_name AS actor, t.name AS salon FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_id LEFT JOIN tenants t ON t.id = a.tenant_id ORDER BY a.created_at DESC LIMIT 100`))).rows));
module.exports = r;
