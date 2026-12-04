const router = require('express').Router();
const notifRouter = require('express').Router();
const { z } = require('zod');
const { requireAuth, requireRole } = require('../../middleware/auth');
const { requireTenant } = require('../../middleware/tenant');
const { bad, notFound, conflict, forbidden } = require('../../errors');
const A = require('./availability');
const S = require('./service');
const P = require('./pricing');
const { BOOKING_SQL, mustGet, toDto } = require('./queries');
const { notify, staffIds, flushEmails } = require('../notifications/service');
const gateway = require('../payments/gateway');

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD.');
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM (24 hour).');
const ids = z.array(z.number().int().positive()).min(1).max(8);
const barberChoice = z.union([z.literal('auto'), z.number().int().positive()]);
const idParam = (req) => z.coerce.number().int().positive().parse(req.params.id);
const STAFF = ['Owner', 'Receptionist'];

// Which branch a request is about: the one given, the receptionist's own, or the only one the salon has
async function resolveBranch(c, req, given) {
  const list = (await c.query('SELECT branch_id FROM branches WHERE is_active ORDER BY branch_id')).rows.map((r) => r.branch_id);
  if (given) { if (!list.includes(given)) throw bad('Branch not found.'); return given; }
  if (req.user.role === 'Receptionist') return (await c.query('SELECT branch_id FROM users WHERE user_id=$1', [req.user.id])).rows[0].branch_id;
  if (list.length === 1) return list[0];
  throw bad('Please choose a branch.', { code: 'BRANCH_REQUIRED' });
}

router.use(requireTenant, requireAuth);

// Free start times for the chosen services (FR-AVL-01, FR-BKG-03)
router.get('/availability', requireRole('Customer', ...STAFF), async (req, res, next) => {
  try {
    const q = z.object({ date, branch_id: z.coerce.number().int().positive().optional(), service_ids: z.string().regex(/^\d+(,\d+)*$/), barber_id: z.union([z.literal('auto'), z.coerce.number().int().positive()]).default('auto') }).parse(req.query);
    const sids = q.service_ids.split(',').map(Number);
    const out = await req.db(async (c) => {
      await A.releaseExpiredHolds(c);
      const ctx = await A.salonContext(c);
      const svc = (await c.query('SELECT service_id, duration_min FROM services WHERE service_id = ANY($1::int[]) AND is_active', [sids])).rows;
      if (svc.length !== new Set(sids).size) throw bad('One or more services are not available at this salon.');
      const dur = svc.reduce((a, s) => a + s.duration_min, 0);
      const branchId = await resolveBranch(c, req, q.branch_id);
      const eligible = await A.eligibleBarbers(c, sids, branchId);
      const pool = q.barber_id === 'auto' ? eligible : eligible.filter((b) => b.id === q.barber_id);
      const days = await A.computeDay(c, ctx, q.date, pool.map((b) => b.id));
      const reasons = [...new Set(pool.map((b) => days.get(b.id).reason).filter(Boolean))];
      const slots = new Map();
      for (const b of pool) for (const s of A.slotsOf(days.get(b.id), dur)) (slots.get(s) || slots.set(s, []).get(s)).push({ id: b.id, name: b.name });
      return { date: q.date, duration_min: dur, slots: [...slots.entries()].sort((a, b) => a[0] - b[0]).map(([s, bs]) => ({ time: A.fmt(s), barbers: bs })), closed_reason: slots.size ? null : (reasons[0] || null) };
    });
    res.json(out);
  } catch (e) { next(e); }
});

// Price preview: package and offer applied, before the customer confirms (FR-OFF-02, FR-MEM-04)
router.post('/quote', requireRole('Customer', ...STAFF), async (req, res, next) => {
  try {
    const b = z.object({ service_ids: ids, offer_code: z.string().trim().max(20).optional(), customer_id: z.number().int().positive().optional() }).parse(req.body);
    const out = await req.db(async (c) => {
      const ctx = await A.salonContext(c);
      const svc = await S.loadServices(c, b.service_ids);
      const customerId = req.user.role === 'Customer' ? req.user.id : (b.customer_id || 0);
      const pr = await P.priceBooking(c, ctx, { customerId, services: svc, offerCode: b.offer_code || null });
      return { subtotal: pr.subtotal, discount: pr.discount, total: pr.total, kind: pr.kind, note: pr.note, membership: pr.membership && { tier: pr.membership.tier, visits_left: pr.membership.visits_left, uses_visit: pr.membership.uses_visit }, offer: pr.offer, lines: pr.lines.map((l) => ({ ...l, name: svc.find((s) => s.service_id === l.service_id).name })) };
    });
    res.json(out);
  } catch (e) { next(e); }
});

// Online booking by a customer (FR-BKG-01..08)
router.post('/', requireRole('Customer'), async (req, res, next) => {
  try {
    const b = z.object({ service_ids: ids, branch_id: z.number().int().positive().optional(), barber_id: barberChoice.default('auto'), date, time, payment_option: z.enum(['advance', 'pay_at_salon']).optional(), offer_code: z.string().trim().max(20).optional() }).parse(req.body);
    const out = await req.db(async (c) => {
      const ctx = await A.salonContext(c);
      const branchId = await resolveBranch(c, req, b.branch_id);
      return S.createBooking(c, ctx, req.tenantId, { source: 'online', branchId, customerId: req.user.id, createdBy: req.user.id, serviceIds: b.service_ids, barber: b.barber_id, date: b.date, time: b.time, pay: b.payment_option, offerCode: b.offer_code || null });
    });
    flushEmails(req.tenantId);
    res.status(201).json({ booking: toDto(out.booking, 'Customer'), pricing: out.pricing, advance_due: out.advance_due });
  } catch (e) { next(e); }
});

// Walk-in booking at the counter (FR-WLK-01..06)
router.post('/walk-in', requireRole(...STAFF), async (req, res, next) => {
  try {
    const b = z.object({
      customer: z.object({ name: z.string().trim().min(2).max(100), phone: z.string().trim().min(7).max(20), email: z.string().trim().email().max(120).optional() }),
      service_ids: ids, branch_id: z.number().int().positive().optional(), barber_id: barberChoice.default('auto'), date: date.optional(), time: time.optional(),
      payment: z.object({ method: z.enum(['cash', 'card', 'online']), amount: z.number().positive() }).optional(), offer_code: z.string().trim().max(20).optional(),
    }).parse(req.body);
    const out = await req.db(async (c) => {
      const ctx = await A.salonContext(c);
      const tid = req.tenantId;
      // existing customer by phone or email, otherwise a basic profile without portal access
      let cu = (await c.query("SELECT * FROM users WHERE role='Customer' AND (phone=$1 OR ($2::text IS NOT NULL AND lower(email)=lower($2)))", [b.customer.phone, b.customer.email || null])).rows[0];
      if (!cu) cu = (await c.query("INSERT INTO users(tenant_id,role,name,email,phone) VALUES ($1,'Customer',$2,$3,$4) RETURNING *", [tid, b.customer.name, b.customer.email || null, b.customer.phone])).rows[0];
      else if (!cu.email && b.customer.email) await c.query('UPDATE users SET email=$2 WHERE user_id=$1', [cu.user_id, b.customer.email]);
      const branchId = await resolveBranch(c, req, b.branch_id);
      const r = await S.createBooking(c, ctx, tid, { source: 'walk_in', branchId, customerId: cu.user_id, createdBy: req.user.id, serviceIds: b.service_ids, barber: b.barber_id, date: b.date || ctx.today, time: b.time, offerCode: b.offer_code || null });
      if (b.payment) await S.recordPayment(c, tid, r.booking.booking_id, { amount: b.payment.amount, method: b.payment.method, type: b.payment.amount >= Number(r.booking.total_amount) ? 'final' : 'advance' });
      return { ...r, booking: await mustGet(c, r.booking.booking_id) };
    });
    flushEmails(req.tenantId);
    res.status(201).json({ booking: toDto(out.booking, req.user.role) });
  } catch (e) { next(e); }
});

// Lists. Staff see the whole salon for a day, customers their own, barbers their own schedule without prices.
router.get('/', async (req, res, next) => {
  try {
    const q = z.object({ date: date.optional(), barber_id: z.coerce.number().int().optional(), branch_id: z.coerce.number().int().optional() }).parse(req.query);
    const out = await req.db(async (c) => {
      await A.releaseExpiredHolds(c);
      const ctx = await A.salonContext(c);
      const where = [], p = [];
      const day = q.date || ctx.today;
      if (req.user.role === 'Customer') where.push(`b.customer_id=$${p.push(req.user.id)}`);
      else { where.push(`to_char(b.start_time AT TIME ZONE ts.timezone,'YYYY-MM-DD')=$${p.push(day)}`); if (req.user.role === 'Barber') where.push(`b.barber_id=$${p.push(req.user.id)}`); else if (q.barber_id) where.push(`b.barber_id=$${p.push(q.barber_id)}`);
        if (req.user.role === 'Receptionist') where.push(`b.branch_id=(SELECT branch_id FROM users WHERE user_id=$${p.push(req.user.id)})`); else if (q.branch_id) where.push(`b.branch_id=$${p.push(q.branch_id)}`); }
      const rows = (await c.query(`${BOOKING_SQL} WHERE ${where.join(' AND ')} ORDER BY b.start_time`, p)).rows;
      return rows.map((b) => toDto(b, req.user.role));
    });
    res.json({ bookings: out });
  } catch (e) { next(e); }
});

// Barber pop-up feed: bookings starting within 5 minutes, services only (FR-NTF-03, FR-BRB-02)
router.get('/alerts/upcoming', requireRole('Barber'), async (req, res, next) => {
  try {
    const rows = await req.db((c) => c.query(`${BOOKING_SQL} WHERE b.barber_id=$1 AND b.status IN ('Confirmed','Waiting') AND b.start_time <= now() + interval '5 minutes' AND b.end_time > now() ORDER BY b.start_time`, [req.user.id]));
    res.json({ alerts: rows.rows.map((b) => toDto(b, 'Barber')) });
  } catch (e) { next(e); }
});

// One booking, only to people allowed to see it
async function visible(req, c) {
  const b = await mustGet(c, idParam(req));
  const r = req.user.role;
  if ((r === 'Customer' && b.customer_id !== req.user.id) || (r === 'Barber' && b.barber_id !== req.user.id)) throw notFound('Booking not found.');
  return b;
}
router.get('/:id', async (req, res, next) => {
  try { res.json({ booking: await req.db(async (c) => toDto(await visible(req, c), req.user.role)) }); } catch (e) { next(e); }
});
router.get('/:id/bill', requireRole('Customer', ...STAFF), async (req, res, next) => {
  try {
    const out = await req.db(async (c) => {
      const b = await visible(req, c);
      const inv = (await c.query('SELECT * FROM invoices WHERE booking_id=$1', [b.booking_id])).rows[0];
      const pays = (await c.query('SELECT payment_id, amount, method, type, status, created_at FROM payments WHERE booking_id=$1 ORDER BY 1', [b.booking_id])).rows;
      const d = toDto(b, 'Customer');
      return { invoice_no: `INV-${String(inv.invoice_id).padStart(6, '0')}`, booking_id: b.booking_id, customer: b.customer_name, barber: b.barber_name, date: b.local_date, start: b.local_start, lines: d.services.map((s) => ({ name: s.name, price: s.price })), subtotal: Number(inv.subtotal), discount: Number(inv.discount), total: Number(inv.total), payments: pays.map((p) => ({ ...p, amount: Number(p.amount) })), balance: d.balance };
    });
    res.json(out);
  } catch (e) { next(e); }
});

// Advance payment through the (mock) gateway; confirms the held slot (FR-PAY-01..03)
router.post('/:id/pay-advance', requireRole('Customer', ...STAFF), async (req, res, next) => {
  try {
    const b = z.object({ token: z.string().max(60).optional(), method: z.enum(['card', 'online']).default('online') }).parse(req.body || {});
    const out = await req.db(async (c) => {
      await A.releaseExpiredHolds(c);
      const bk = await visible(req, c);
      if (bk.status !== 'Pending Payment') throw conflict(bk.status === 'Cancelled' ? 'This slot was released because the advance was not paid in time. Please book again.' : 'No advance is due for this booking.', { code: bk.status === 'Cancelled' ? 'HOLD_EXPIRED' : 'NOT_PENDING' });
      const due = S.round2(Number(bk.total_amount) * (bk.policy_snapshot?.advance_percent ?? 100) / 100);
      const ch = await gateway.charge({ amount: due, method: b.method, token: b.token });
      if (!ch.ok) throw new (require('../../errors').HttpError)(402, ch.error, { code: 'PAYMENT_FAILED' });
      await S.recordPayment(c, req.tenantId, bk.booking_id, { amount: due, method: b.method, type: 'advance', reference: ch.reference });
      await S.confirmAfterAdvance(c, req.tenantId, await A.salonContext(c), bk.booking_id);
      return toDto(await mustGet(c, bk.booking_id), req.user.role);
    });
    flushEmails(req.tenantId);
    res.json({ booking: out });
  } catch (e) { next(e); }
});

// Counter payment: cash, card or online (FR-PAY-04, FR-WLK-06)
router.post('/:id/payments', requireRole(...STAFF), async (req, res, next) => {
  try {
    const b = z.object({ amount: z.number().positive(), method: z.enum(['cash', 'card', 'online']), type: z.enum(['advance', 'final']).default('final') }).parse(req.body);
    const out = await req.db(async (c) => {
      const bk = await mustGet(c, idParam(req));
      if (['Cancelled', 'No-show'].includes(bk.status)) throw conflict(`A ${bk.status} booking cannot take payments.`);
      const balance = Number(bk.total_amount) - Number(bk.paid_total);
      if (b.amount > balance + 0.001) throw bad(`The balance due is Rs ${balance}.`);
      await S.recordPayment(c, req.tenantId, bk.booking_id, b);
      if (bk.status === 'Pending Payment' && b.type === 'advance') await S.confirmAfterAdvance(c, req.tenantId, await A.salonContext(c), bk.booking_id);
      return toDto(await mustGet(c, bk.booking_id), req.user.role);
    });
    flushEmails(req.tenantId);
    res.status(201).json({ booking: out });
  } catch (e) { next(e); }
});

// Status lifecycle
router.post('/:id/check-in', requireRole(...STAFF), async (req, res, next) => {
  try { res.json({ booking: await req.db(async (c) => { const id = idParam(req); await S.setStatus(c, id, 'Confirmed', 'Waiting'); return toDto(await mustGet(c, id), req.user.role); }) }); } catch (e) { next(e); }
});
const barberOwns = async (req, c) => { const b = await mustGet(c, idParam(req)); if (req.user.role === 'Barber' && b.barber_id !== req.user.id) throw notFound('Booking not found.'); return b; };
router.post('/:id/start', requireRole('Barber', 'Owner'), async (req, res, next) => {
  try { res.json({ booking: await req.db(async (c) => { const b = await barberOwns(req, c); await S.setStatus(c, b.booking_id, 'Waiting', 'In Progress'); return toDto(await mustGet(c, b.booking_id), req.user.role); }) }); } catch (e) { next(e); }
});
router.post('/:id/complete', requireRole('Barber', 'Owner'), async (req, res, next) => {
  try {
    const out = await req.db(async (c) => {
      const b = await barberOwns(req, c);
      await S.setStatus(c, b.booking_id, 'In Progress', 'Completed');
      const full = await mustGet(c, b.booking_id);
      const bal = Math.max(0, Number(full.total_amount) - Number(full.paid_total));
      for (const id of await staffIds(c)) await notify(c, req.tenantId, id, 'service_completed', `${full.customer_name}'s service (booking #${full.booking_id}) is complete. Balance to collect: Rs ${bal}.`);
      if (full.customer_has_account) await notify(c, req.tenantId, full.customer_id, 'feedback_request', `How was your visit with ${full.barber_name}? Rate booking #${full.booking_id}.`);
      return toDto(full, req.user.role);
    });
    res.json({ booking: out });
  } catch (e) { next(e); }
});
router.post('/:id/cancel', requireRole('Customer', ...STAFF), async (req, res, next) => {
  try {
    const out = await req.db(async (c) => {
      const b = await visible(req, c);
      const r = await S.cancelBooking(c, await A.salonContext(c), req.tenantId, b, req.user);
      return { ...r, booking: toDto(await mustGet(c, b.booking_id), req.user.role) };
    });
    flushEmails(req.tenantId);
    res.json(out);
  } catch (e) { next(e); }
});
router.post('/:id/reschedule', requireRole('Customer', ...STAFF), async (req, res, next) => {
  try {
    const b = z.object({ date, time, barber_id: barberChoice.optional() }).parse(req.body);
    const out = await req.db(async (c) => {
      const cur = await visible(req, c);
      await S.rescheduleBooking(c, await A.salonContext(c), req.tenantId, cur, req.user, { date: b.date, time: b.time, barber: b.barber_id });
      return { booking: toDto(await mustGet(c, cur.booking_id), req.user.role) };
    });
    flushEmails(req.tenantId);
    res.json(out);
  } catch (e) { next(e); }
});
router.post('/:id/no-show', requireRole(...STAFF), async (req, res, next) => {
  try {
    const out = await req.db(async (c) => { const b = await mustGet(c, idParam(req)); const r = await S.markNoShow(c, await A.salonContext(c), req.tenantId, b); return { ...r, booking: toDto(await mustGet(c, b.booking_id), req.user.role) }; });
    res.json(out);
  } catch (e) { next(e); }
});

// In-app notifications of the logged-in user
notifRouter.use(requireTenant, requireAuth);
notifRouter.get('/', async (req, res, next) => {
  try {
    const r = await req.db((c) => c.query("SELECT notification_id AS id, type, message, is_read, created_at FROM notifications WHERE user_id=$1 AND channel='in_app' ORDER BY notification_id DESC LIMIT 50", [req.user.id]));
    res.json({ notifications: r.rows, unread: r.rows.filter((n) => !n.is_read).length });
  } catch (e) { next(e); }
});
notifRouter.post('/:id/read', async (req, res, next) => {
  try {
    const r = await req.db((c) => c.query('UPDATE notifications SET is_read=TRUE WHERE notification_id=$1 AND user_id=$2', [idParam(req), req.user.id]));
    if (!r.rowCount) throw notFound('Notification not found.');
    res.status(204).end();
  } catch (e) { next(e); }
});
module.exports = { router, notifRouter };
