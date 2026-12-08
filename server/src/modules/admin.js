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

r.get('/stats', async (_req, res) => {
  res.json(await withPlatform(async (c) => {
    const one = async (sql) => (await c.query(sql)).rows[0];
    return {
      tenants: await one(`SELECT count(*) AS total, count(*) FILTER (WHERE status = 'active') AS active, count(*) FILTER (WHERE status = 'suspended') AS suspended, count(*) FILTER (WHERE status = 'trial') AS trial FROM tenants`),
      totals: await one(`SELECT (SELECT count(*) FROM branches) AS branches, (SELECT count(*) FROM staff_profiles WHERE status <> 'deactivated') AS staff, (SELECT count(*) FROM customers) AS customers,
                                (SELECT count(*) FROM bookings) AS bookings, (SELECT count(*) FROM bookings WHERE start_at > now() - interval '30 days' AND status = 'completed') AS completed_30d`),
      mrr_pkr: (await one(`SELECT COALESCE(sum(p.monthly_price_pkr),0) AS v FROM tenants t JOIN saas_plans p ON p.id = t.plan_id WHERE t.status IN ('active','trial')`)).v,
      by_plan: (await c.query(`SELECT p.name, p.code, count(t.id) AS tenants FROM saas_plans p LEFT JOIN tenants t ON t.plan_id = p.id GROUP BY p.id ORDER BY p.monthly_price_pkr`)).rows,
      bookings_per_day: (await c.query(`SELECT (start_at AT TIME ZONE 'Asia/Karachi')::date AS day, count(*) AS bookings FROM bookings WHERE start_at > now() - interval '14 days' AND start_at < now() + interval '1 day' AND status NOT IN ('cancelled','rejected') GROUP BY 1 ORDER BY 1`)).rows,
    };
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
  const b = z.object({ status: z.enum(['trial', 'active', 'suspended', 'cancelled']).optional(), plan_code: z.enum(['free', 'standard', 'premium']).optional() }).parse(req.body);
  res.json(await withPlatform(async (c) => {
    const t = (await c.query('SELECT * FROM tenants WHERE id = $1', [id])).rows[0];
    if (!t) throw notFound('Salon not found.');
    if (b.plan_code) {
      const plan = (await c.query('SELECT * FROM saas_plans WHERE code = $1', [b.plan_code])).rows[0];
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
  const b = z.object({ name: z.string().min(2).max(160), slug: z.string().regex(/^[a-z0-9][a-z0-9-]{1,58}[a-z0-9]$/), city: z.string().max(80).optional(), plan_code: z.enum(['free', 'standard', 'premium']).default('free'),
    owner: z.object({ full_name: z.string().min(2), email: z.string().email(), password: z.string().min(8).max(72) }), branch_name: z.string().min(2).max(120).optional() }).parse(req.body);
  const hash = await bcrypt.hash(b.owner.password, cfg.bcryptRounds);
  res.status(201).json(await withPlatform(async (c) => {
    if ((await c.query('SELECT 1 FROM users WHERE lower(email) = lower($1)', [b.owner.email])).rowCount) throw conflict('Owner email already exists.');
    const plan = (await c.query('SELECT * FROM saas_plans WHERE code = $1', [b.plan_code])).rows[0];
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

r.get('/plans', async (_req, res) => res.json((await withPlatform((c) => c.query(`SELECT p.*, (SELECT count(*) FROM tenants t WHERE t.plan_id = p.id) AS tenants FROM saas_plans p ORDER BY monthly_price_pkr`))).rows));
r.put('/plans/:code', async (req, res) => {
  const b = z.object({ monthly_price_pkr: z.number().min(0), branch_limit: z.number().int().min(1), staff_per_branch_limit: z.number().int().min(1) }).parse(req.body);
  await withPlatform((c) => c.query('UPDATE saas_plans SET monthly_price_pkr = $2, branch_limit = $3, staff_per_branch_limit = $4 WHERE code = $1', [req.params.code, b.monthly_price_pkr, b.branch_limit, b.staff_per_branch_limit]));
  res.json({ ok: true });
});
r.get('/audit', async (_req, res) => res.json((await withPlatform((c) => c.query(`SELECT a.id, a.action, a.target_type, a.metadata, a.created_at, u.full_name AS actor, t.name AS salon FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_id LEFT JOIN tenants t ON t.id = a.tenant_id ORDER BY a.created_at DESC LIMIT 100`))).rows));
module.exports = r;
