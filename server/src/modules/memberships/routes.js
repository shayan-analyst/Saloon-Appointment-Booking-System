// Membership packages: the salon defines tiers, customers buy them (or build a custom one), reception sees members (FR-MEM-01..06)
const router = require('express').Router();
const { z } = require('zod');
const defaults = require('../../db/defaults');
const { requireAuth, requireRole } = require('../../middleware/auth');
const { requireTenant } = require('../../middleware/tenant');
const { bad, notFound, conflict, forbidden } = require('../../errors');
const A = require('../bookings/availability');
const gateway = require('../payments/gateway');
const { notify } = require('../notifications/service');

const STAFF = ['Owner', 'Receptionist'];
const round2 = (n) => Math.round(n * 100) / 100;
router.use(requireTenant, requireAuth);

async function needFeature(c) {
  const ctx = await A.salonContext(c);
  if (!ctx.features.memberships) throw forbidden('This salon\'s plan does not include membership packages.');
  return ctx;
}
const planDto = (p) => ({ id: p.plan_id, tier: p.tier, billing_cycle: p.billing_cycle, price: Number(p.price), visits_included: p.visits_included, discount_percent: p.discount_percent, benefits: p.benefits, includes_premium: p.includes_premium, no_advance: p.no_advance, is_active: p.is_active });

router.get('/plans', async (req, res, next) => {
  try {
    const rows = await req.db(async (c) => { const ctx = await A.salonContext(c); if (!ctx.features.memberships) return []; return (await c.query(`SELECT * FROM membership_plans ${req.user.role === 'Owner' ? '' : 'WHERE is_active'} ORDER BY array_position(ARRAY['Bronze','Silver','Gold','Platinum'], tier), billing_cycle DESC`)).rows; });
    res.json({ plans: rows.map(planDto), bundle_discount: defaults.bundleDiscount });
  } catch (e) { next(e); }
});
router.patch('/plans/:id', requireRole('Owner'), async (req, res, next) => {
  try {
    const id = z.coerce.number().int().positive().parse(req.params.id);
    const b = z.object({ price: z.number().min(0).max(10_000_000).optional(), visits_included: z.number().int().min(1).max(999).nullable().optional(), discount_percent: z.number().int().min(0).max(100).optional(), benefits: z.string().max(300).optional(), is_active: z.boolean().optional() }).parse(req.body);
    const r = await req.db(async (c) => {
      await needFeature(c);
      const cur = (await c.query('SELECT * FROM membership_plans WHERE plan_id=$1', [id])).rows[0];
      if (!cur) throw notFound('Package not found.');
      const m = { ...cur, ...Object.fromEntries(Object.entries(b).filter(([, v]) => v !== undefined)) };
      return (await c.query('UPDATE membership_plans SET price=$2, visits_included=$3, discount_percent=$4, benefits=$5, is_active=$6 WHERE plan_id=$1 RETURNING *', [id, m.price, m.visits_included, m.discount_percent, m.benefits, m.is_active])).rows[0];
    });
    res.json({ plan: planDto(r) });
  } catch (e) { next(e); }
});

// price of a custom package: normal price of the chosen services x months, minus the bundle discount (Table 9.4)
async function quoteCustom(c, items, months) {
  if (!defaults.bundleDiscount[months]) throw bad('Choose 1, 3 or 12 months.');
  const ids = items.map((i) => i.service_id);
  const svc = (await c.query('SELECT service_id, name, price FROM services WHERE service_id = ANY($1::int[]) AND is_active', [ids])).rows;
  if (svc.length !== new Set(ids).size) throw bad('One or more services are not available at this salon.');
  const perMonth = round2(items.reduce((a, i) => a + Number(svc.find((s) => s.service_id === i.service_id).price) * i.quantity, 0));
  const gross = round2(perMonth * months), pct = defaults.bundleDiscount[months];
  return { per_month: perMonth, months, gross, bundle_discount_percent: pct, price: round2(gross * (100 - pct) / 100), items: items.map((i) => ({ ...i, name: svc.find((s) => s.service_id === i.service_id).name })) };
}
const customBody = z.object({ items: z.array(z.object({ service_id: z.number().int().positive(), quantity: z.number().int().min(1).max(31) })).min(1).max(10), months: z.number().int() });
router.post('/custom/quote', requireRole('Customer', ...STAFF), async (req, res, next) => {
  try { const b = customBody.parse(req.body); res.json(await req.db(async (c) => { await needFeature(c); return quoteCustom(c, b.items, b.months); })); } catch (e) { next(e); }
});

async function grant(c, tenantId, ctx, customerId, plan, custom, price) {
  const cur = (await c.query("SELECT 1 FROM customer_memberships WHERE customer_id=$1 AND status='Active' AND end_date >= $2::date", [customerId, ctx.today])).rowCount;
  if (cur) throw conflict('This customer already has an active package.', { code: 'ALREADY_MEMBER' });
  const months = custom ? custom.months : (plan.billing_cycle === 'yearly' ? 12 : 1);
  const m = (await c.query(`INSERT INTO customer_memberships(tenant_id,customer_id,plan_id,start_date,end_date,visits_left,discount_percent,price_paid)
    VALUES ($1,$2,$3,$4::date,($4::date + ($5 || ' months')::interval)::date - 1,$6,$7,$8) RETURNING *`, [tenantId, customerId, plan?.plan_id ?? null, ctx.today, String(months), plan ? plan.visits_included : null, plan ? plan.discount_percent : 0, price])).rows[0];
  if (custom) for (const i of custom.items) await c.query('INSERT INTO custom_package_items(tenant_id,membership_id,service_id,quantity) VALUES ($1,$2,$3,$4)', [tenantId, m.membership_id, i.service_id, i.quantity * months]);
  await notify(c, tenantId, customerId, 'membership_active', `Your ${plan ? plan.tier : 'custom'} package is active until ${m.end_date.toISOString ? m.end_date.toISOString().slice(0, 10) : m.end_date}.`);
  return m;
}

// Buying a package: the customer pays online; reception can sell it at the counter for a customer (FR-MEM-02)
router.post('/buy', requireRole('Customer', ...STAFF), async (req, res, next) => {
  try {
    const b = z.object({ plan_id: z.number().int().positive().optional(), custom: customBody.optional(), customer_id: z.number().int().positive().optional(), method: z.enum(['cash', 'card', 'online']).default('online'), token: z.string().max(60).optional() }).refine((x) => !!x.plan_id !== !!x.custom, 'Choose a package or build a custom one.').parse(req.body);
    const out = await req.db(async (c) => {
      const ctx = await needFeature(c);
      const customerId = req.user.role === 'Customer' ? req.user.id : b.customer_id;
      if (!customerId) throw bad('Choose the customer.');
      const cu = (await c.query("SELECT user_id FROM users WHERE user_id=$1 AND role='Customer'", [customerId])).rows[0];
      if (!cu) throw notFound('Customer not found.');
      let plan = null, quote = null, price;
      if (b.plan_id) { plan = (await c.query('SELECT * FROM membership_plans WHERE plan_id=$1 AND is_active', [b.plan_id])).rows[0]; if (!plan) throw notFound('Package not found.'); price = Number(plan.price); }
      else { quote = await quoteCustom(c, b.custom.items, b.custom.months); price = quote.price; }
      if (req.user.role === 'Customer') { const ch = await gateway.charge({ amount: price, method: b.method === 'cash' ? 'online' : b.method, token: b.token }); if (!ch.ok) throw new (require('../../errors').HttpError)(402, ch.error, { code: 'PAYMENT_FAILED' }); }
      const m = await grant(c, req.tenantId, ctx, customerId, plan, quote, price);
      return { membership_id: m.membership_id, price_paid: price, valid_until: m.end_date };
    });
    res.status(201).json(out);
  } catch (e) { next(e); }
});

// The customer's own package, with a renewal hint seven days before the end (FR-MEM-05)
router.get('/mine', requireRole('Customer'), async (req, res, next) => {
  try {
    const out = await req.db(async (c) => {
      const ctx = await A.salonContext(c);
      const m = (await c.query(`SELECT m.*, p.tier, p.billing_cycle, p.benefits, to_char(m.end_date,'YYYY-MM-DD') AS end_s, (m.end_date - $2::date) AS days_left FROM customer_memberships m LEFT JOIN membership_plans p ON p.plan_id=m.plan_id
        WHERE m.customer_id=$1 AND m.status='Active' AND m.end_date >= $2::date ORDER BY m.end_date DESC LIMIT 1`, [req.user.id, ctx.today])).rows[0];
      if (!m) return { membership: null };
      const items = m.plan_id ? [] : (await c.query('SELECT i.service_id, s.name, i.quantity FROM custom_package_items i JOIN services s ON s.service_id=i.service_id WHERE i.membership_id=$1', [m.membership_id])).rows;
      return { membership: { id: m.membership_id, tier: m.tier || 'Custom', billing_cycle: m.billing_cycle || 'custom', visits_left: m.visits_left, discount_percent: m.discount_percent, valid_until: m.end_s, days_left: m.days_left, renew_soon: m.days_left <= 7, benefits: m.benefits, items } };
    });
    res.json(out);
  } catch (e) { next(e); }
});

// Active members and how much they used (FR-MEM-06)
router.get('/', requireRole(...STAFF), async (req, res, next) => {
  try {
    const rows = await req.db(async (c) => (await c.query(`SELECT m.membership_id, u.name, u.phone, COALESCE(p.tier,'Custom') AS tier, m.visits_left, to_char(m.end_date,'YYYY-MM-DD') AS valid_until, m.status, m.price_paid,
        (SELECT count(*) FROM membership_usage x WHERE x.membership_id=m.membership_id)::int AS visits_used
      FROM customer_memberships m JOIN users u ON u.user_id=m.customer_id LEFT JOIN membership_plans p ON p.plan_id=m.plan_id ORDER BY m.end_date DESC`)).rows);
    res.json({ members: rows });
  } catch (e) { next(e); }
});
module.exports = router;
