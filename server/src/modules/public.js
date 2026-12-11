// Public salon discovery and the booking wizard's data (no login required)
const express = require('express');
const { notFound } = require('../errors');
const { withPlatform, withTenant } = require('../db/pool');
const { loadTenant, needTenant } = require('../middleware/context');
const { z, uuid, dateStr } = require('../lib/util');
const av = require('../lib/availability');
const r = express.Router();

r.get('/salons', async (_req, res) => {
  res.json((await withPlatform((c) => c.query(
    `SELECT t.slug, t.name, t.city, t.description, p.name AS plan,
            (SELECT count(*) FROM branches b WHERE b.tenant_id = t.id AND b.status = 'active') AS branch_count,
            (SELECT round(avg(rv.rating)::numeric, 1) FROM reviews rv WHERE rv.tenant_id = t.id AND rv.moderation_status = 'visible') AS rating,
            (SELECT count(*) FROM reviews rv WHERE rv.tenant_id = t.id AND rv.moderation_status = 'visible') AS review_count,
            (SELECT min(s.price_pkr) FROM services s WHERE s.tenant_id = t.id AND s.active) AS from_price,
            (SELECT json_agg(json_build_object('id', b.id, 'name', b.name, 'city', b.city, 'address', b.address) ORDER BY b.branch_code) FROM branches b WHERE b.tenant_id = t.id AND b.status = 'active') AS branches
       FROM tenants t JOIN saas_plans p ON p.id = t.plan_id WHERE t.status IN ('trial','active') ORDER BY t.name`))).rows);
});

// Login-page directory for demos: platform admin, then every salon with its people, grouped by role.
// Lists only active accounts and never any password. Set DEMO_DIRECTORY=off to disable in a real deployment.
r.get('/directory', async (_req, res) => {
  if (process.env.DEMO_DIRECTORY === 'off') return res.json({ platform: [], salons: [] });
  const rank = "ARRAY['owner','branch_manager','receptionist','service_professional','cleaner']";
  res.json(await withPlatform(async (c) => {
    const platform = (await c.query(`SELECT full_name AS name, email FROM users WHERE is_super_admin AND status = 'active' ORDER BY created_at`)).rows;
    const rows = (await c.query(
      `SELECT t.slug, t.name AS salon, t.city, p.name AS plan, t.created_at, u.full_name AS name, u.email, m.is_owner,
              (SELECT r.code FROM user_role_assignments a JOIN roles r ON r.id = a.role_id WHERE a.user_id = u.id AND a.tenant_id = t.id
                ORDER BY array_position(${rank}, r.code::text) NULLS LAST LIMIT 1) AS role_code,
              sp.job_designation AS designation,
              (SELECT string_agg(b.branch_code, ', ' ORDER BY b.branch_code) FROM staff_branches sb JOIN branches b ON b.id = sb.branch_id WHERE sb.staff_id = sp.id) AS branches
         FROM tenants t JOIN saas_plans p ON p.id = t.plan_id
         JOIN tenant_memberships m ON m.tenant_id = t.id JOIN users u ON u.id = m.user_id AND u.status = 'active'
         LEFT JOIN staff_profiles sp ON sp.tenant_id = t.id AND sp.user_id = u.id
        WHERE t.status IN ('trial','active') AND (sp.id IS NULL OR sp.status = 'active')
        ORDER BY p.monthly_price_pkr DESC, t.created_at, t.name, u.full_name`)).rows;
    const cust = (await c.query(
      `SELECT t.slug, x.full_name AS name, x.email FROM tenants t
         CROSS JOIN LATERAL (SELECT cu.full_name, u.email FROM customers cu JOIN users u ON u.id = cu.user_id AND u.status = 'active'
                              WHERE cu.tenant_id = t.id ORDER BY cu.created_at, u.email LIMIT 3) x
        WHERE t.status IN ('trial','active')`)).rows;
    const out = new Map();
    for (const x of rows) {
      if (!out.has(x.slug)) out.set(x.slug, { slug: x.slug, name: x.salon, city: x.city, plan: x.plan, owner: [], manager: [], reception: [], barber: [], cleaner: [], other: [], customer: [] });
      const g = out.get(x.slug);
      const key = x.is_owner ? 'owner' : { branch_manager: 'manager', receptionist: 'reception', service_professional: 'barber', cleaner: 'cleaner' }[x.role_code] || 'other';
      g[key].push({ name: x.name, email: x.email, branches: x.branches, designation: x.designation });
    }
    for (const x of cust) out.get(x.slug)?.customer.push({ name: x.name, email: x.email });
    return { platform, salons: [...out.values()] };
  }));
});

r.use(loadTenant, needTenant);
r.use((req, _res, next) => (['suspended', 'cancelled'].includes(req.tenant.status) ? next(notFound('Salon not found.')) : next()));

r.get('/salon', async (req, res) => {
  res.json(await withTenant(req.tenant.id, async (c) => {
    const branches = (await c.query(
      `SELECT b.id, b.branch_code, b.name, b.address, b.city, b.phone,
              (SELECT json_agg(json_build_object('weekday', h.weekday, 'open', h.open_time, 'close', h.close_time, 'closed', h.is_closed) ORDER BY h.weekday) FROM branch_hours h WHERE h.branch_id = b.id) AS hours,
              json_build_object('cancel_window_hrs', p.cancel_window_hrs, 'advance_required', p.advance_required, 'advance_percent', p.advance_percent, 'slot_hold_min', p.slot_hold_min, 'booking_horizon_days', p.booking_horizon_days) AS policy
         FROM branches b LEFT JOIN branch_policies p ON p.branch_id = b.id WHERE b.status = 'active' ORDER BY b.branch_code`)).rows;
    const services = (await c.query(
      `SELECT s.id, s.name, s.description, s.duration_min, s.price_pkr, sc.name AS category,
              (SELECT json_agg(json_build_object('branch_id', bs.branch_id, 'price', COALESCE(bs.price_override_pkr, s.price_pkr))) FROM branch_services bs WHERE bs.service_id = s.id AND bs.active) AS branches
         FROM services s JOIN service_categories sc ON sc.id = s.category_id WHERE s.active ORDER BY sc.name, s.name`)).rows;
    const team = (await c.query(
      `SELECT sp.id, u.full_name, sp.job_designation, sp.bio, array_agg(DISTINCT sb.branch_id) AS branch_ids,
              (SELECT round(avg(rv.rating)::numeric,1) FROM reviews rv JOIN bookings k ON k.id = rv.booking_id WHERE k.professional_id = sp.id AND rv.moderation_status = 'visible') AS rating
         FROM staff_profiles sp JOIN users u ON u.id = sp.user_id JOIN staff_branches sb ON sb.staff_id = sp.id
        WHERE sp.status = 'active' AND sp.job_designation IN ('Barber','Hair Stylist','Spa Therapist') GROUP BY sp.id, u.full_name ORDER BY u.full_name`)).rows;
    const reviews = (await c.query(
      `SELECT rv.rating, rv.comment, rv.created_at, cu.full_name AS customer FROM reviews rv JOIN customers cu ON cu.id = rv.customer_id
        WHERE rv.moderation_status = 'visible' AND rv.comment IS NOT NULL ORDER BY rv.created_at DESC LIMIT 8`)).rows;
    const stats = (await c.query(`SELECT round(avg(rating)::numeric,1) AS rating, count(*) AS count FROM reviews WHERE moderation_status = 'visible'`)).rows[0];
    const packages = (await c.query(`SELECT id, name, kind, price_pkr, validity_days, discount_percent, session_count, benefits FROM customer_packages WHERE active ORDER BY price_pkr`)).rows;
    return { salon: { slug: req.tenant.slug, name: req.tenant.name, city: req.tenant.city, description: req.tenant.description, plan: req.tenant.plan_name }, branches, services, team, reviews, rating: stats, packages };
  }));
});

r.get('/availability', async (req, res) => {
  const q = z.object({ branch_id: uuid, service_ids: z.string().min(36), date: dateStr, professional_id: uuid.optional() }).parse(req.query);
  const out = await withTenant(req.tenant.id, async (c) => {
    await av.expireHolds(c);
    return av.slotsFor(c, { branchId: q.branch_id, serviceIds: q.service_ids.split(',').map((s) => uuid.parse(s)), date: q.date, professionalId: q.professional_id || null });
  });
  const total = out.services.reduce((s, x) => s + Number(x.price_pkr), 0);
  res.json({ date: q.date, closed: out.closed || null, services: out.services.map((s) => ({ id: s.id, name: s.name, price_pkr: s.price_pkr })), total_pkr: total, professionals: out.professionals, slots: out.slots,
    policy: { advance_required: out.branch.advance_required, advance_percent: out.branch.advance_percent, cancel_window_hrs: out.branch.cancel_window_hrs } });
});
module.exports = r;
