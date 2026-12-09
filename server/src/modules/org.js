// Salon structure: branches (hours, policies, holidays), service catalogue, subscription
const express = require('express');
const { HttpError, bad, forbidden, notFound, conflict } = require('../errors');
const { withPlatform } = require('../db/pool');
const { tenantAuth, need, guardBranch } = require('../middleware/context');
const { z, uuid, dateStr, timeStr, audit } = require('../lib/util');
const r = express.Router();
r.use(...tenantAuth);

const hoursSchema = z.array(z.object({ weekday: z.number().int().min(0).max(6), open: timeStr.optional(), close: timeStr.optional(), closed: z.boolean().default(false) })).max(7);
const policySchema = z.object({
  cancel_window_hrs: z.number().int().min(0).max(168), advance_required: z.boolean(), advance_percent: z.number().int().min(0).max(100),
  buffer_min: z.number().int().min(0).max(60), booking_horizon_days: z.number().int().min(1).max(180), slot_hold_min: z.number().int().min(1).max(120),
  no_show_policy: z.enum(['advance_kept', 'advance_refunded', 'warning_only']),
}).partial();

async function setHours(c, tid, branchId, hours) {
  for (const h of hours) {
    await c.query(`INSERT INTO branch_hours(tenant_id, branch_id, weekday, open_time, close_time, is_closed) VALUES ($1,$2,$3,$4,$5,$6)
                   ON CONFLICT (branch_id, weekday) DO UPDATE SET open_time = EXCLUDED.open_time, close_time = EXCLUDED.close_time, is_closed = EXCLUDED.is_closed`,
      [tid, branchId, h.weekday, h.open || '11:00', h.close || '21:00', h.closed]);
  }
}
async function setPolicy(c, tid, branchId, p) {
  const cols = Object.keys(p);
  if (!cols.length) return;
  const ins = ['tenant_id', 'branch_id', ...cols];
  await c.query(`INSERT INTO branch_policies(${ins.join(',')}) VALUES (${ins.map((_, i) => '$' + (i + 1)).join(',')})
                 ON CONFLICT (branch_id) DO UPDATE SET ${cols.map((k) => `${k} = EXCLUDED.${k}`).join(',')}`, [tid, branchId, ...cols.map((k) => p[k])]);
}

// ---------- branches
r.get('/branches', async (req, res) => {
  const a = req.access;
  res.json(await req.db(async (c) => {
    const scope = a.isPlatform || a.isOwner ? null : (a.branches('branch.view') ?? null);
    if (!a.isStaff && !a.isPlatform) {
      return (await c.query(`SELECT id, branch_code, name, address, city, phone FROM branches WHERE status = 'active' ORDER BY branch_code`)).rows;
    }
    return (await c.query(
      `SELECT b.id, b.branch_code, b.name, b.address, b.city, b.phone, b.status,
              (SELECT count(*) FROM staff_branches sb JOIN staff_profiles sp ON sp.id = sb.staff_id WHERE sb.branch_id = b.id AND sp.status = 'active') AS staff_count,
              (SELECT json_agg(json_build_object('weekday', h.weekday, 'open', h.open_time, 'close', h.close_time, 'closed', h.is_closed) ORDER BY h.weekday) FROM branch_hours h WHERE h.branch_id = b.id) AS hours,
              to_jsonb(p) - 'tenant_id' - 'branch_id' AS policy
         FROM branches b LEFT JOIN branch_policies p ON p.branch_id = b.id
        WHERE ($1::uuid[] IS NULL OR b.id = ANY($1)) ORDER BY b.branch_code`, [scope])).rows;
  }));
});

r.post('/branches', need('branch.manage'), async (req, res) => {
  const b = z.object({ name: z.string().min(2).max(120), address: z.string().max(200).optional(), city: z.string().max(80).optional(), phone: z.string().max(30).optional(), branch_code: z.string().min(2).max(12).optional(), hours: hoursSchema.optional(), policy: policySchema.optional() }).parse(req.body);
  if (!req.access.can('branch.manage', null) || req.access.branches('branch.manage') !== null) throw forbidden('Only the owner can add branches.');
  res.status(201).json(await req.db(async (c) => {
    const n = (await c.query(`SELECT count(*)::int n FROM branches WHERE status = 'active'`)).rows[0].n;
    if (n >= req.tenant.branch_limit) throw new HttpError(409, `Your ${req.tenant.plan_name} plan allows ${req.tenant.branch_limit} branch${req.tenant.branch_limit === 1 ? '' : 'es'}. Upgrade the plan to add more.`, { code: 'PLAN_LIMIT' });
    const code = b.branch_code || (req.tenant.slug.slice(0, 3).toUpperCase() + '-' + String((await c.query('SELECT count(*)::int n FROM branches')).rows[0].n + 1).padStart(2, '0'));
    const row = (await c.query('INSERT INTO branches(tenant_id, branch_code, name, address, city, phone) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *', [req.tenant.id, code, b.name, b.address || null, b.city || null, b.phone || null])).rows[0];
    await setHours(c, req.tenant.id, row.id, b.hours || [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, open: '11:00', close: '21:00', closed: false })));
    await setPolicy(c, req.tenant.id, row.id, { cancel_window_hrs: 2, advance_required: false, advance_percent: 0, buffer_min: 0, booking_horizon_days: 30, slot_hold_min: 10, no_show_policy: 'warning_only', ...(b.policy || {}) });
    await audit(c, req, 'branch.created', 'branch', row.id, { name: b.name });
    return row;
  }));
});

r.put('/branches/:id', async (req, res) => {
  const id = uuid.parse(req.params.id);
  guardBranch(req, 'branch.manage', id);
  const b = z.object({ name: z.string().min(2).max(120).optional(), address: z.string().max(200).nullish(), city: z.string().max(80).nullish(), phone: z.string().max(30).nullish(), status: z.enum(['active', 'inactive']).optional(), hours: hoursSchema.optional(), policy: policySchema.optional() }).parse(req.body);
  res.json(await req.db(async (c) => {
    const cur = (await c.query('SELECT * FROM branches WHERE id = $1', [id])).rows[0];
    if (!cur) throw notFound('Branch not found.');
    await c.query('UPDATE branches SET name = $2, address = $3, city = $4, phone = $5, status = $6 WHERE id = $1',
      [id, b.name ?? cur.name, b.address === undefined ? cur.address : b.address, b.city === undefined ? cur.city : b.city, b.phone === undefined ? cur.phone : b.phone, b.status ?? cur.status]);
    if (b.hours) await setHours(c, req.tenant.id, id, b.hours);
    if (b.policy) await setPolicy(c, req.tenant.id, id, b.policy);
    await audit(c, req, 'branch.updated', 'branch', id, { fields: Object.keys(b) });
    return { id, ok: true };
  }));
});

r.get('/branches/:id/holidays', async (req, res) => {
  const id = uuid.parse(req.params.id);
  res.json((await req.db((c) => c.query(`SELECT id, branch_id, holiday_date, reason FROM holidays WHERE (branch_id = $1 OR branch_id IS NULL) AND holiday_date >= current_date - 30 ORDER BY holiday_date`, [id]))).rows);
});
r.post('/branches/:id/holidays', async (req, res) => {
  const id = uuid.parse(req.params.id); guardBranch(req, 'branch.manage', id);
  const b = z.object({ holiday_date: dateStr, reason: z.string().max(120).optional() }).parse(req.body);
  res.status(201).json((await req.db((c) => c.query('INSERT INTO holidays(tenant_id, branch_id, holiday_date, reason) VALUES ($1,$2,$3,$4) RETURNING *', [req.tenant.id, id, b.holiday_date, b.reason || null]))).rows[0]);
});
r.delete('/holidays/:id', need('branch.manage'), async (req, res) => {
  await req.db((c) => c.query('DELETE FROM holidays WHERE id = $1', [uuid.parse(req.params.id)]));
  res.json({ ok: true });
});

// ---------- services
r.get('/services', async (req, res) => {
  const branchId = req.query.branch_id ? uuid.parse(req.query.branch_id) : null;
  res.json((await req.db((c) => c.query(
    `SELECT s.id, s.name, s.description, s.duration_min, s.buffer_min, s.price_pkr, s.active, s.eligible_designations, sc.id AS category_id, sc.name AS category,
            (SELECT json_agg(json_build_object('branch_id', bs.branch_id, 'price_override_pkr', bs.price_override_pkr, 'active', bs.active)) FROM branch_services bs WHERE bs.service_id = s.id) AS branches
       FROM services s JOIN service_categories sc ON sc.id = s.category_id
      WHERE ($1::uuid IS NULL OR EXISTS (SELECT 1 FROM branch_services bs WHERE bs.service_id = s.id AND bs.branch_id = $1 AND bs.active)) ${req.access.isStaff || req.access.isPlatform ? '' : 'AND s.active'}
      ORDER BY sc.name, s.name`, [branchId]))).rows);
});
r.get('/categories', async (req, res) => res.json((await req.db((c) => c.query('SELECT id, name FROM service_categories ORDER BY name'))).rows));
r.post('/categories', need('service.manage'), async (req, res) => {
  const { name } = z.object({ name: z.string().min(2).max(80) }).parse(req.body);
  res.status(201).json((await req.db((c) => c.query('INSERT INTO service_categories(tenant_id, name) VALUES ($1,$2) RETURNING id, name', [req.tenant.id, name]))).rows[0]);
});
const svcSchema = z.object({ name: z.string().min(2).max(120), description: z.string().max(300).nullish(), category_id: uuid, duration_min: z.number().int().min(5).max(480), buffer_min: z.number().int().min(0).max(60).default(0), price_pkr: z.number().min(0).max(1e6),
  eligible_designations: z.array(z.enum(['Barber', 'Hair Stylist', 'Spa Therapist'])).min(1).default(['Barber']), branch_ids: z.array(uuid).optional(), active: z.boolean().default(true) });
async function setBranchServices(c, tid, serviceId, branchIds) {
  await c.query('DELETE FROM branch_services WHERE service_id = $1 AND NOT (branch_id = ANY($2))', [serviceId, branchIds]);
  for (const bid of branchIds) await c.query('INSERT INTO branch_services(tenant_id, branch_id, service_id) VALUES ($1,$2,$3) ON CONFLICT (branch_id, service_id) DO UPDATE SET active = true', [tid, bid, serviceId]);
}
r.post('/services', need('service.manage'), async (req, res) => {
  const b = svcSchema.parse(req.body);
  res.status(201).json(await req.db(async (c) => {
    const s = (await c.query('INSERT INTO services(tenant_id, category_id, name, description, duration_min, buffer_min, price_pkr, eligible_designations, active) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *',
      [req.tenant.id, b.category_id, b.name, b.description || null, b.duration_min, b.buffer_min, b.price_pkr, b.eligible_designations, b.active])).rows[0];
    const branches = b.branch_ids || (await c.query(`SELECT id FROM branches WHERE status = 'active'`)).rows.map((x) => x.id);
    await setBranchServices(c, req.tenant.id, s.id, branches);
    await audit(c, req, 'service.created', 'service', s.id, { name: b.name, price: b.price_pkr });
    return s;
  }));
});
r.put('/services/:id', need('service.manage'), async (req, res) => {
  const id = uuid.parse(req.params.id); const b = svcSchema.partial().parse(req.body);
  res.json(await req.db(async (c) => {
    const cur = (await c.query('SELECT * FROM services WHERE id = $1', [id])).rows[0];
    if (!cur) throw notFound('Service not found.');
    const m = { ...cur, ...b };
    await c.query('UPDATE services SET category_id=$2, name=$3, description=$4, duration_min=$5, buffer_min=$6, price_pkr=$7, eligible_designations=$8, active=$9 WHERE id = $1',
      [id, m.category_id, m.name, m.description, m.duration_min, m.buffer_min, m.price_pkr, m.eligible_designations, m.active]);
    if (b.branch_ids) await setBranchServices(c, req.tenant.id, id, b.branch_ids);
    await audit(c, req, 'service.updated', 'service', id, { fields: Object.keys(b) });
    return { id, ok: true };
  }));
});
r.put('/branches/:bid/services/:sid', async (req, res) => {
  const bid = uuid.parse(req.params.bid); const sid = uuid.parse(req.params.sid); guardBranch(req, 'service.manage', bid);
  const b = z.object({ price_override_pkr: z.number().min(0).nullish(), active: z.boolean().optional() }).parse(req.body);
  await req.db((c) => c.query(`INSERT INTO branch_services(tenant_id, branch_id, service_id, price_override_pkr, active) VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (branch_id, service_id) DO UPDATE SET price_override_pkr = $4, active = $5`, [req.tenant.id, bid, sid, b.price_override_pkr ?? null, b.active ?? true]));
  res.json({ ok: true });
});

// ---------- subscription and plan limits (FR-49 is enforced where seats are consumed: employees / branches)
async function usage(c) {
  const br = (await c.query(`SELECT b.id, b.name, b.branch_code, (SELECT count(*) FROM staff_branches sb JOIN staff_profiles sp ON sp.id = sb.staff_id WHERE sb.branch_id = b.id AND sp.status <> 'deactivated') AS staff FROM branches b WHERE b.status = 'active' ORDER BY b.branch_code`)).rows;
  return { branches: br.length, per_branch: br };
}
r.get('/subscription', need('subscription.view'), async (req, res) => {
  res.json(await req.db(async (c) => {
    const subs = (await c.query('SELECT s.*, p.name AS plan_name FROM tenant_subscriptions s JOIN saas_plans p ON p.id = s.plan_id ORDER BY s.starts_on DESC, s.status LIMIT 12')).rows;
    return { tenant: { name: req.tenant.name, plan: req.tenant.plan_code, plan_name: req.tenant.plan_name, branch_limit: req.tenant.branch_limit, staff_per_branch_limit: req.tenant.staff_per_branch_limit, features: req.tenant.features }, usage: await usage(c), history: subs };
  }));
});
r.get('/plans', async (req, res) => res.json((await withPlatform((c) => c.query(`SELECT code, name, monthly_price_pkr, branch_limit, staff_per_branch_limit, features FROM saas_plans WHERE status = 'active' AND COALESCE(features->>'custom','false') <> 'true' ORDER BY monthly_price_pkr`))).rows));
r.post('/subscription/change', need('subscription.manage'), async (req, res) => {
  const b = z.object({ plan_code: z.enum(['free', 'standard', 'premium']), billing_cycle: z.enum(['monthly', 'yearly']).default('monthly') }).parse(req.body);
  res.json(await withPlatform(async (c) => {
    await c.query("SELECT set_config('app.tenant_id', $1, true)", [req.tenant.id]);
    const plan = (await c.query('SELECT * FROM saas_plans WHERE code = $1', [b.plan_code])).rows[0];
    const brs = (await c.query(`SELECT b.name, (SELECT count(*) FROM staff_branches sb JOIN staff_profiles sp ON sp.id = sb.staff_id WHERE sb.branch_id = b.id AND sp.status <> 'deactivated') AS n FROM branches b WHERE b.tenant_id = $1 AND b.status = 'active'`, [req.tenant.id])).rows;
    if (brs.length > plan.branch_limit) throw conflict(`You have ${brs.length} branches; ${plan.name} allows ${plan.branch_limit}. Deactivate branches first.`, { code: 'OVER_LIMIT' });
    const over = brs.find((x) => x.n > plan.staff_per_branch_limit);
    if (over) throw conflict(`${over.name} has ${over.n} staff; ${plan.name} allows ${plan.staff_per_branch_limit} per branch.`, { code: 'OVER_LIMIT' });
    const price = b.billing_cycle === 'yearly' ? plan.monthly_price_pkr * 10 : plan.monthly_price_pkr;
    await c.query(`UPDATE tenant_subscriptions SET status = 'cancelled', ends_on = current_date WHERE tenant_id = $1 AND status = 'active'`, [req.tenant.id]);
    await c.query(`INSERT INTO tenant_subscriptions(tenant_id, plan_id, billing_cycle, price_snapshot_pkr, starts_on, ends_on, status) VALUES ($1,$2,$3,$4,current_date, current_date + $5::int,'active')`, [req.tenant.id, plan.id, b.billing_cycle, price, b.billing_cycle === 'yearly' ? 365 : 30]);
    await c.query('UPDATE tenants SET plan_id = $2 WHERE id = $1', [req.tenant.id, plan.id]);
    await c.query('INSERT INTO audit_logs(tenant_id, actor_id, action, target_type, target_id, metadata) VALUES ($1,$2,$3,$4,$5,$6)', [req.tenant.id, req.user.id, 'subscription.changed', 'tenant', req.tenant.id, { plan: b.plan_code, cycle: b.billing_cycle, mock_payment: price }]);
    return { plan: plan.code, price_pkr: price };
  }));
});
module.exports = r;
