// Customers, membership packages & memberships, reviews
const express = require('express');
const { HttpError, bad, forbidden, notFound, conflict } = require('../errors');
const { tenantAuth, need, needCustomer } = require('../middleware/context');
const { z, uuid, audit, notify } = require('../lib/util');
const r = express.Router();
r.use(...tenantAuth);
const PKG_CAP = { basic: 2, standard: 4, custom: 20 };

r.get('/customers', need('customer.view'), async (req, res) => {
  const q = (req.query.q || '').toString().slice(0, 60);
  const lim = Math.min(parseInt(req.query.limit || '50', 10) || 50, 200); const off = parseInt(req.query.offset || '0', 10) || 0;
  res.json(await req.db(async (c) => {
    const rows = (await c.query(
      `SELECT cu.id, cu.full_name, cu.phone, cu.email, cu.notes, cu.created_at, (cu.user_id IS NOT NULL) AS has_account,
              (SELECT count(*) FROM bookings b WHERE b.customer_id = cu.id AND b.status = 'completed') AS visits,
              (SELECT max(b.start_at) FROM bookings b WHERE b.customer_id = cu.id AND b.status = 'completed') AS last_visit,
              (SELECT p.name FROM customer_memberships m JOIN customer_packages p ON p.id = m.package_id WHERE m.customer_id = cu.id AND m.status = 'active' AND m.ends_on >= current_date ORDER BY m.ends_on DESC LIMIT 1) AS membership
         FROM customers cu WHERE ($1 = '' OR cu.full_name ILIKE '%' || $1 || '%' OR cu.phone ILIKE '%' || $1 || '%') ORDER BY cu.full_name LIMIT ${lim} OFFSET ${off}`, [q])).rows;
    const total = (await c.query(`SELECT count(*)::int n FROM customers cu WHERE ($1 = '' OR cu.full_name ILIKE '%' || $1 || '%' OR cu.phone ILIKE '%' || $1 || '%')`, [q])).rows[0].n;
    return { total, rows };
  }));
});
r.post('/customers', need('customer.manage'), async (req, res) => {
  const b = z.object({ full_name: z.string().min(2).max(120), phone: z.string().min(7).max(30), email: z.string().email().optional(), notes: z.string().max(300).optional() }).parse(req.body);
  res.status(201).json((await req.db((c) => c.query('INSERT INTO customers(tenant_id, full_name, phone, email, notes) VALUES ($1,$2,$3,$4,$5) RETURNING *', [req.tenant.id, b.full_name, b.phone, b.email || null, b.notes || null]))).rows[0]);
});
r.get('/customers/:id', need('customer.view'), async (req, res) => {
  const id = uuid.parse(req.params.id);
  res.json(await req.db(async (c) => {
    const cu = (await c.query('SELECT id, full_name, phone, email, notes, communication_pref, created_at FROM customers WHERE id = $1', [id])).rows[0];
    if (!cu) throw notFound('Customer not found.');
    const [bk, ms, st] = await Promise.all([
      c.query(`SELECT b.id, b.start_at, b.status, b.total_pkr, br.name AS branch, u.full_name AS professional,
                      (SELECT string_agg(s.name, ', ') FROM booking_items bi JOIN services s ON s.id = bi.service_id WHERE bi.booking_id = b.id) AS services
                 FROM bookings b JOIN branches br ON br.id = b.branch_id JOIN staff_profiles sp ON sp.id = b.professional_id JOIN users u ON u.id = sp.user_id WHERE b.customer_id = $1 ORDER BY b.start_at DESC LIMIT 30`, [id]),
      c.query(`SELECT m.id, p.name, m.starts_on, m.ends_on, m.remaining_usage, m.status, m.benefit_snapshot FROM customer_memberships m JOIN customer_packages p ON p.id = m.package_id WHERE m.customer_id = $1 ORDER BY m.starts_on DESC`, [id]),
      c.query(`SELECT count(*) FILTER (WHERE status = 'completed') AS visits, count(*) FILTER (WHERE status = 'no_show') AS no_shows, COALESCE(sum(total_pkr) FILTER (WHERE status = 'completed'), 0) AS spent FROM bookings WHERE customer_id = $1`, [id]),
    ]);
    return { ...cu, stats: st.rows[0], bookings: bk.rows, memberships: ms.rows };
  }));
});
r.patch('/customers/:id', need('customer.manage'), async (req, res) => {
  const id = uuid.parse(req.params.id);
  const b = z.object({ full_name: z.string().min(2).max(120).optional(), email: z.string().email().nullish(), notes: z.string().max(300).nullish() }).parse(req.body);
  await req.db((c) => c.query('UPDATE customers SET full_name = COALESCE($2, full_name), email = COALESCE($3, email), notes = COALESCE($4, notes) WHERE id = $1', [id, b.full_name || null, b.email ?? null, b.notes ?? null]));
  res.json({ ok: true });
});

// ---------- membership packages (the salon's own offers to customers)
r.get('/packages', async (req, res) => {
  res.json((await req.db((c) => c.query(`SELECT id, name, kind, price_pkr, validity_days, discount_percent, session_count, benefits, active,
      (SELECT count(*) FROM customer_memberships m WHERE m.package_id = customer_packages.id AND m.status = 'active') AS active_members FROM customer_packages ${req.access.isStaff || req.access.isPlatform ? '' : 'WHERE active'} ORDER BY price_pkr`))).rows);
});
const pkgSchema = z.object({ name: z.string().min(2).max(80), kind: z.enum(['monthly', 'yearly', 'custom']), price_pkr: z.number().min(0), validity_days: z.number().int().min(1).max(730), discount_percent: z.number().int().min(0).max(100).default(0), session_count: z.number().int().min(1).nullish(), benefits: z.string().max(300).nullish(), active: z.boolean().default(true) });
r.post('/packages', need('membership.manage'), async (req, res) => {
  const b = pkgSchema.parse(req.body);
  res.status(201).json(await req.db(async (c) => {
    const cap = PKG_CAP[req.tenant.features?.membership] ?? 2;
    const n = (await c.query('SELECT count(*)::int n FROM customer_packages WHERE active').catch(() => ({ rows: [{ n: 0 }] }))).rows[0].n;
    if (n >= cap) throw new HttpError(409, `Your ${req.tenant.plan_name} plan allows ${cap} membership packages.`, { code: 'PLAN_LIMIT' });
    const p = (await c.query('INSERT INTO customer_packages(tenant_id, name, kind, price_pkr, validity_days, discount_percent, session_count, benefits, active) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *', [req.tenant.id, b.name, b.kind, b.price_pkr, b.validity_days, b.discount_percent, b.session_count || null, b.benefits || null, b.active])).rows[0];
    await audit(c, req, 'package.created', 'package', p.id, { name: b.name });
    return p;
  }));
});
r.put('/packages/:id', need('membership.manage'), async (req, res) => {
  const id = uuid.parse(req.params.id); const b = pkgSchema.partial().parse(req.body);
  await req.db(async (c) => {
    const cur = (await c.query('SELECT * FROM customer_packages WHERE id = $1', [id])).rows[0];
    if (!cur) throw notFound('Package not found.');
    const m = { ...cur, ...b };
    await c.query('UPDATE customer_packages SET name=$2, kind=$3, price_pkr=$4, validity_days=$5, discount_percent=$6, session_count=$7, benefits=$8, active=$9 WHERE id = $1', [id, m.name, m.kind, m.price_pkr, m.validity_days, m.discount_percent, m.session_count, m.benefits, m.active]);
    await audit(c, req, 'package.updated', 'package', id, b);
  });
  res.json({ ok: true });
});

async function sell(c, req, customerId, packageId, soldBy) {
  const p = (await c.query('SELECT * FROM customer_packages WHERE id = $1 AND active', [packageId])).rows[0];
  if (!p) throw notFound('Package not found.');
  if ((await c.query(`SELECT 1 FROM customer_memberships m WHERE m.customer_id = $1 AND m.package_id = $2 AND m.status = 'active' AND m.ends_on >= current_date`, [customerId, packageId])).rowCount) throw conflict('This customer already has this membership active.');
  const m = (await c.query(`INSERT INTO customer_memberships(tenant_id, customer_id, package_id, starts_on, ends_on, remaining_usage, price_snapshot_pkr, benefit_snapshot, status, sold_by)
      VALUES ($1,$2,$3,current_date,current_date + $4::int,$5,$6,$7,'active',$8) RETURNING *`,
    [req.tenant.id, customerId, packageId, p.validity_days, p.session_count, p.price_pkr, { discount_percent: p.discount_percent, benefits: p.benefits, package: p.name }, soldBy])).rows[0];
  return m;
}
r.post('/customers/:id/memberships', need('membership.sell'), async (req, res) => {
  const { package_id } = z.object({ package_id: uuid }).parse(req.body);
  res.status(201).json(await req.db(async (c) => { const m = await sell(c, req, uuid.parse(req.params.id), package_id, req.user.id); await audit(c, req, 'membership.sold', 'customer', req.params.id, { package: package_id }); return m; }));
});
r.post('/memberships/buy', needCustomer, async (req, res) => {
  const { package_id } = z.object({ package_id: uuid }).parse(req.body);
  res.status(201).json(await req.db(async (c) => {
    const m = await sell(c, req, req.access.customerId, package_id, null);
    await notify(c, req.tenant.id, { userId: req.user.id, customerId: req.access.customerId, event: 'membership_active', message: `Your ${m.benefit_snapshot.package} membership is active until ${m.ends_on.toISOString?.().slice(0, 10) || m.ends_on}.` });
    return { ...m, mock_payment: { ref: 'MOCK-' + Math.random().toString(36).slice(2, 10).toUpperCase(), amount_pkr: m.price_snapshot_pkr } };
  }));
});
r.get('/memberships', async (req, res) => {
  const mine = !req.access.isStaff && !req.access.isPlatform;
  if (!mine && !req.access.can('membership.view')) throw forbidden();
  res.json((await req.db((c) => c.query(
    `SELECT m.id, m.customer_id, cu.full_name AS customer, p.name AS package, p.kind, m.starts_on, m.ends_on, m.remaining_usage, m.price_snapshot_pkr, m.benefit_snapshot, m.status
       FROM customer_memberships m JOIN customers cu ON cu.id = m.customer_id JOIN customer_packages p ON p.id = m.package_id
      WHERE ($1::uuid IS NULL OR m.customer_id = $1) ORDER BY m.ends_on DESC LIMIT 200`, [mine ? req.access.customerId : null]))).rows);
});

// ---------- reviews
r.post('/reviews', needCustomer, async (req, res) => {
  const b = z.object({ booking_id: uuid, rating: z.number().int().min(1).max(5), comment: z.string().max(300).optional() }).parse(req.body);
  res.status(201).json(await req.db(async (c) => {
    const bk = (await c.query('SELECT id, status FROM bookings WHERE id = $1 AND customer_id = $2', [b.booking_id, req.access.customerId])).rows[0];
    if (!bk) throw notFound('Booking not found.');
    if (bk.status !== 'completed') throw conflict('You can review a booking after it is completed.');
    return (await c.query('INSERT INTO reviews(tenant_id, booking_id, customer_id, rating, comment) VALUES ($1,$2,$3,$4,$5) RETURNING *', [req.tenant.id, b.booking_id, req.access.customerId, b.rating, b.comment || null])).rows[0];
  }));
});
r.get('/reviews', need('review.view'), async (req, res) => {
  const scope = req.access.branches('review.view');
  res.json(await req.db(async (c) => {
    const rows = (await c.query(
      `SELECT rv.id, rv.rating, rv.comment, rv.moderation_status, rv.created_at, cu.full_name AS customer, b.branch_id, br.name AS branch, u.full_name AS professional
         FROM reviews rv JOIN bookings b ON b.id = rv.booking_id JOIN customers cu ON cu.id = rv.customer_id JOIN branches br ON br.id = b.branch_id
         JOIN staff_profiles sp ON sp.id = b.professional_id JOIN users u ON u.id = sp.user_id
        WHERE ($1::uuid[] IS NULL OR b.branch_id = ANY($1)) AND ($2::uuid IS NULL OR b.branch_id = $2) ORDER BY rv.created_at DESC LIMIT 100`, [scope, req.query.branch_id || null])).rows;
    const avg = rows.length ? Math.round(rows.reduce((s, x) => s + x.rating, 0) / rows.length * 10) / 10 : null;
    return { average: avg, count: rows.length, rows };
  }));
});
r.patch('/reviews/:id', need('review.moderate'), async (req, res) => {
  const b = z.object({ moderation_status: z.enum(['visible', 'hidden', 'flagged']) }).parse(req.body);
  await req.db(async (c) => { await c.query('UPDATE reviews SET moderation_status = $2 WHERE id = $1', [uuid.parse(req.params.id), b.moderation_status]); await audit(c, req, 'review.' + b.moderation_status, 'review', req.params.id); });
  res.json({ ok: true });
});
module.exports = r;
