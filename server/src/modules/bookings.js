const express = require('express');
const { HttpError, bad, forbidden, notFound, conflict } = require('../errors');
const { tenantAuth, need, guardBranch } = require('../middleware/context');
const { z, uuid, dateStr, toDate, addMin, audit, notify, page } = require('../lib/util');
const av = require('../lib/availability');
const r = express.Router();
r.use(...tenantAuth);

const TRANSITIONS = {
  requested: ['confirmed', 'rejected', 'cancelled'],
  pending_payment: ['confirmed', 'cancelled'],
  confirmed: ['checked_in', 'cancelled', 'no_show'],
  checked_in: ['in_service', 'cancelled', 'no_show'],
  in_service: ['completed'],
};
const money = (n) => Math.round(n * 100) / 100;

// Price the services for a customer: branch price, membership discount or covered session
async function price(c, services, customerId, startDate) {
  const subtotal = services.reduce((s, x) => s + Number(x.price_pkr), 0);
  let membership = null; let discount = 0; let covered = false;
  const ms = (await c.query(
    `SELECT m.*, p.kind FROM customer_memberships m JOIN customer_packages p ON p.id = m.package_id
      WHERE m.customer_id = $1 AND m.status = 'active' AND $2::date BETWEEN m.starts_on AND m.ends_on ORDER BY m.ends_on`,
    [customerId, startDate])).rows;
  const sess = ms.find((m) => m.remaining_usage != null && m.remaining_usage > 0);
  if (sess) { membership = sess; covered = true; discount = subtotal; }
  else {
    const best = ms.filter((m) => Number(m.benefit_snapshot?.discount_percent) > 0).sort((a, b) => b.benefit_snapshot.discount_percent - a.benefit_snapshot.discount_percent)[0];
    if (best) { membership = best; discount = Math.floor(subtotal * best.benefit_snapshot.discount_percent / 100); }
  }
  return { subtotal, discount, total: money(subtotal - discount), membership, covered };
}

async function history(c, tenantId, id, from, to, by, note) {
  await c.query('INSERT INTO booking_status_history(tenant_id, booking_id, from_status, to_status, changed_by, note) VALUES ($1,$2,$3,$4,$5,$6)', [tenantId, id, from, to, by, note || null]);
}

async function createBooking(c, req, i) {
  await av.expireHolds(c);
  const tid = req.tenant.id;
  const online = i.source === 'online';
  const slot = await av.resolveSlot(c, { branchId: i.branch_id, serviceIds: i.service_ids, start: i.start, professionalId: i.professional_id || null, lead: online ? 30 : -30, online });
  const { branch, services, professional, startDate, endDate } = slot;
  const pr = await price(c, services, i.customer_id, startDate);
  const needAdvance = online && branch.advance_required && pr.total > 0;
  const status = needAdvance ? 'pending_payment' : i.source === 'walk_in' ? 'checked_in' : 'confirmed';
  const snap = { cancel_window_hrs: branch.cancel_window_hrs, advance_required: branch.advance_required, advance_percent: branch.advance_percent, no_show_policy: branch.no_show_policy };
  const b = (await c.query(
    `INSERT INTO bookings(tenant_id, branch_id, customer_id, professional_id, start_at, end_at, source, status, subtotal_pkr, discount_pkr, total_pkr, membership_id, hold_expires_at, assign_mode, policy_snapshot, notes, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING *`,
    [tid, branch.id, i.customer_id, professional.id, startDate, endDate, i.source, status, pr.subtotal, pr.discount, pr.total, pr.membership?.id || null,
      needAdvance ? addMin(new Date(), branch.slot_hold_min || 10) : null, slot.assign_mode, snap, i.notes || null, req.user.id])).rows[0];
  for (const s of services) {
    await c.query('INSERT INTO booking_items(tenant_id, booking_id, service_id, professional_id, price_snapshot, duration_snapshot, covered_by_membership) VALUES ($1,$2,$3,$4,$5,$6,$7)',
      [tid, b.id, s.id, professional.id, s.price_pkr, s.duration_min, pr.covered]);
  }
  if (pr.covered) await c.query('UPDATE customer_memberships SET remaining_usage = remaining_usage - 1 WHERE id = $1', [pr.membership.id]);
  await history(c, tid, b.id, null, status, req.user.id, `Booking created (${i.source})`);
  const cu = (await c.query('SELECT user_id, full_name FROM customers WHERE id = $1', [i.customer_id])).rows[0];
  const pu = (await c.query('SELECT user_id FROM staff_profiles WHERE id = $1', [professional.id])).rows[0];
  const when = startDate.toLocaleString('en-GB', { timeZone: 'Asia/Karachi', weekday: 'short', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
  await notify(c, tid, { userId: cu.user_id, customerId: i.customer_id, bookingId: b.id, event: status === 'pending_payment' ? 'booking_pending' : 'booking_confirmed',
    message: status === 'pending_payment' ? `Pay the advance within ${branch.slot_hold_min} minutes to confirm your ${when} booking at ${branch.name}.` : `Your appointment on ${when} at ${branch.name} is confirmed.` });
  await notify(c, tid, { userId: pu.user_id, bookingId: b.id, event: status === 'checked_in' ? 'customer_arrived' : 'booking_new', message: status === 'checked_in' ? `Walk-in customer ${cu.full_name} is waiting for you.` : `New booking ${when} for ${cu.full_name}` });
  return { ...b, advance_due_pkr: needAdvance ? money(pr.total * branch.advance_percent / 100) : 0 };
}

const BOOKING_SELECT = `
  SELECT b.id, b.branch_id, br.name AS branch_name, br.branch_code, b.customer_id, cu.full_name AS customer_name, cu.phone AS customer_phone,
         b.professional_id, pu.full_name AS professional_name, sp.job_designation AS professional_role,
         b.start_at, b.end_at, b.source, b.status, b.subtotal_pkr, b.discount_pkr, b.total_pkr, b.hold_expires_at, b.notes, b.cancel_reason, b.created_at,
         (SELECT string_agg(s.name, ', ' ORDER BY s.name) FROM booking_items bi JOIN services s ON s.id = bi.service_id WHERE bi.booking_id = b.id) AS services,
         COALESCE((SELECT sum(amount_pkr) FROM payments p WHERE p.booking_id = b.id AND p.status IN ('succeeded','partially_refunded') AND p.kind IN ('advance','balance')), 0)
           - COALESCE((SELECT sum(amount_pkr) FROM payments p WHERE p.booking_id = b.id AND p.kind = 'refund' AND p.status = 'succeeded'), 0) AS paid_pkr
    FROM bookings b JOIN branches br ON br.id = b.branch_id JOIN customers cu ON cu.id = b.customer_id
    JOIN staff_profiles sp ON sp.id = b.professional_id JOIN users pu ON pu.id = sp.user_id`;

// What the caller may see: customers their own, professionals own (booking.view.own), staff by branch scope
function scope(req, where, args) {
  const a = req.access;
  if (a.isPlatform) return;
  if (a.isStaff) {
    const br = a.branches('booking.view');
    if (br === null) return;
    if (br.length) { args.push(br); where.push(`b.branch_id = ANY($${args.length})`); return; }
    if (a.can('booking.view.own') && a.staffId) { args.push(a.staffId); where.push(`b.professional_id = $${args.length}`); return; }
    throw forbidden();
  }
  if (a.customerId) { args.push(a.customerId); where.push(`b.customer_id = $${args.length}`); return; }
  throw forbidden();
}

// Staff who only see their own bookings (barbers) get no contact details and no money; the desk and managers see everything.
function lens(req) {
  const a = req.access;
  if (a.isPlatform || !a.isStaff) return { phone: true, money: true };
  return { phone: a.can('customer.view'), money: a.can('payment.record') || a.can('invoice.view') || a.can('report.view') };
}
const MONEY = ['subtotal_pkr', 'discount_pkr', 'total_pkr', 'paid_pkr', 'balance_due_pkr'];
function mask(req, b) {
  const v = lens(req); const o = { ...b };
  if (!v.phone) o.customer_phone = null;
  if (!v.money) { MONEY.forEach((k) => delete o[k]); o.masked = true; }
  return o;
}
function ownOnly(req) {
  const a = req.access;
  if (a.isPlatform || !a.isStaff) return false;
  const br = a.branches('booking.view');
  return br !== null && !br.length;
}

// ---------- list (scoped to what the caller may see)
r.get('/', async (req, res) => {
  const q = z.object({ branch_id: uuid.optional(), professional_id: uuid.optional(), status: z.string().optional(), date: dateStr.optional(), from: dateStr.optional(), to: dateStr.optional(), customer_id: uuid.optional(), q: z.string().max(60).optional() }).parse(req.query);
  const where = []; const args = [];
  scope(req, where, args);
  const add = (sql, v) => { args.push(v); where.push(sql.replace('?', `$${args.length}`)); };
  if (q.branch_id) add('b.branch_id = ?', q.branch_id);
  if (q.professional_id) add('b.professional_id = ?', q.professional_id);
  if (q.customer_id) add('b.customer_id = ?', q.customer_id);
  if (q.status) add('b.status = ANY(?)', q.status.split(','));
  if (q.date) { add('b.start_at >= ?', toDate(q.date, '00:00')); add('b.start_at < ?', toDate(q.date, '23:59:59')); }
  if (q.from) add('b.start_at >= ?', toDate(q.from, '00:00'));
  if (q.to) add('b.start_at <= ?', toDate(q.to, '23:59:59'));
  if (q.q) { args.push(`%${q.q}%`); where.push(`(cu.full_name ILIKE $${args.length} OR cu.phone ILIKE $${args.length})`); }
  const { limit, offset } = page(req.query);
  const sql = `${BOOKING_SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY b.start_at ${req.query.order === 'desc' ? 'DESC' : 'ASC'} LIMIT ${limit} OFFSET ${offset}`;
  res.json(await req.db(async (c) => { await av.expireHolds(c); return (await c.query(sql, args)).rows.map((x) => mask(req, x)); }));
});

r.get('/mine', async (req, res) => {
  if (!req.access.customerId) throw forbidden('Customer account required.');
  res.json(await req.db(async (c) => {
    await av.expireHolds(c);
    return (await c.query(`${BOOKING_SELECT} WHERE b.customer_id = $1 ORDER BY b.start_at DESC LIMIT 100`, [req.access.customerId])).rows;
  }));
});

r.get('/:id', async (req, res) => {
  const id = uuid.parse(req.params.id);
  res.json(await req.db(async (c) => {
    const where = ['b.id = $1']; const args = [id]; scope(req, where, args);
    const b = (await c.query(`${BOOKING_SELECT} WHERE ${where.join(' AND ')}`, args)).rows[0];
    if (!b) throw notFound('Booking not found.');
    const [items, hist, pays, inv] = await Promise.all([
      c.query('SELECT bi.service_id, s.name, bi.price_snapshot, bi.duration_snapshot, bi.covered_by_membership FROM booking_items bi JOIN services s ON s.id = bi.service_id WHERE bi.booking_id = $1', [id]),
      c.query('SELECT h.from_status, h.to_status, h.changed_at, h.note, u.full_name AS changed_by FROM booking_status_history h LEFT JOIN users u ON u.id = h.changed_by WHERE h.booking_id = $1 ORDER BY h.changed_at, h.id', [id]),
      c.query('SELECT id, amount_pkr, kind, method, status, provider_ref, created_at FROM payments WHERE booking_id = $1 ORDER BY created_at', [id]),
      c.query('SELECT invoice_no, subtotal_pkr, discount_pkr, tax_pkr, total_pkr, issued_at FROM invoices WHERE booking_id = $1', [id]),
    ]);
    const adv = (await c.query('SELECT policy_snapshot FROM bookings WHERE id = $1', [id])).rows[0].policy_snapshot;
    const full = { ...b, items: items.rows, history: hist.rows, payments: pays.rows, invoice: inv.rows[0] || null, policy: adv, balance_due_pkr: Math.max(0, money(b.total_pkr - b.paid_pkr)) };
    const out = mask(req, full);
    if (out.masked) { out.items = items.rows.map((i) => ({ service_id: i.service_id, name: i.name, duration_snapshot: i.duration_snapshot })); out.payments = []; out.invoice = null; out.policy = null; }
    return out;
  }));
});

// ---------- create
const createSchema = z.object({
  branch_id: uuid, service_ids: z.array(uuid).min(1).max(6), start: z.string().datetime({ offset: true }),
  professional_id: uuid.nullish(), notes: z.string().max(300).optional(),
  source: z.enum(['online', 'walk_in', 'phone', 'admin']).optional(),
  customer_id: uuid.optional(), customer: z.object({ full_name: z.string().min(2).max(120), phone: z.string().min(7).max(30), email: z.string().email().optional() }).optional(),
});
r.post('/', async (req, res) => {
  const b = createSchema.parse(req.body);
  const a = req.access;
  const out = await req.db(async (c) => {
    let source = b.source || 'online'; let customerId = b.customer_id;
    const staffCreate = a.isStaff || a.isPlatform;
    if (staffCreate) {
      const need_ = source === 'walk_in' ? 'booking.walkin' : 'booking.create';
      if (!a.can(need_, b.branch_id)) throw forbidden();
      if (source === 'online') source = 'phone';
      if (!customerId) {
        if (!b.customer) throw bad('Choose a customer or enter name and phone.');
        const ex = await c.query('SELECT id FROM customers WHERE phone = $1', [b.customer.phone]);
        customerId = ex.rowCount ? ex.rows[0].id : (await c.query('INSERT INTO customers(tenant_id, full_name, phone, email) VALUES ($1,$2,$3,$4) RETURNING id', [req.tenant.id, b.customer.full_name, b.customer.phone, b.customer.email || null])).rows[0].id;
      }
    } else {
      if (!a.customerId) throw forbidden();
      customerId = a.customerId; source = 'online';
    }
    return createBooking(c, req, { ...b, source, customer_id: customerId });
  });
  res.status(201).json(out);
});

// ---------- status flow (check-in, start, complete, no-show)
async function loadFor(c, req, id, key) {
  const b = (await c.query('SELECT * FROM bookings WHERE id = $1 FOR UPDATE', [id])).rows[0];
  if (!b) throw notFound('Booking not found.');
  const a = req.access;
  if (a.isPlatform) return b;
  if (key === 'customer') { if (b.customer_id !== a.customerId) throw notFound('Booking not found.'); return b; }
  if (a.can(key, b.branch_id) && (a.branches('booking.view') === null || a.branches('booking.view').includes(b.branch_id) || a.can('booking.view', b.branch_id))) return b;
  if (a.can(key) && a.staffId === b.professional_id && a.can('booking.view.own')) return b; // own bookings only
  throw forbidden();
}

async function refund(c, req, b, amount, note) {
  const paid = (await c.query(`SELECT id, method FROM payments WHERE booking_id = $1 AND kind IN ('advance','balance') AND status = 'succeeded' ORDER BY created_at LIMIT 1`, [b.id])).rows[0];
  await c.query(`INSERT INTO payments(tenant_id, branch_id, booking_id, amount_pkr, kind, method, status, provider_ref, recorded_by) VALUES ($1,$2,$3,$4,'refund',$5,'succeeded',$6,$7)`,
    [b.tenant_id, b.branch_id, b.id, amount, paid?.method || 'other', 'MOCK-RF-' + b.id.slice(0, 8), req.user.id]);
  if (paid) await c.query(`UPDATE payments SET status = 'refunded' WHERE id = $1 AND $2 >= amount_pkr`, [paid.id, amount]);
  await history(c, b.tenant_id, b.id, b.status, b.status, req.user.id, note);
}

async function invoiceFor(c, b) {
  const ex = (await c.query('SELECT invoice_no FROM invoices WHERE booking_id = $1', [b.id])).rows[0];
  if (ex) return ex.invoice_no;
  const code = (await c.query('SELECT branch_code FROM branches WHERE id = $1', [b.branch_id])).rows[0].branch_code;
  const n = (await c.query(`SELECT count(*)::int n FROM invoices i JOIN bookings k ON k.id = i.booking_id WHERE k.branch_id = $1`, [b.branch_id])).rows[0].n + 1;
  const no = `INV-${code}-${String(n).padStart(5, '0')}`;
  await c.query('INSERT INTO invoices(tenant_id, booking_id, invoice_no, subtotal_pkr, discount_pkr, total_pkr) VALUES ($1,$2,$3,$4,$5,$6)', [b.tenant_id, b.id, no, b.subtotal_pkr, b.discount_pkr, b.total_pkr]);
  return no;
}

r.patch('/:id/status', async (req, res) => {
  const id = uuid.parse(req.params.id);
  const body = z.object({ status: z.enum(['confirmed', 'checked_in', 'in_service', 'completed', 'no_show', 'rejected']), note: z.string().max(200).optional(), payment_method: z.enum(['cash', 'card', 'bank_transfer', 'online_gateway', 'other']).optional() }).parse(req.body);
  res.json(await req.db(async (c) => {
    const b = await loadFor(c, req, id, 'booking.status.update');
    if (ownOnly(req) && !['in_service', 'completed'].includes(body.status)) throw forbidden('Only the front desk can check customers in or mark no-shows. You can start and complete your own services.');
    if (!(TRANSITIONS[b.status] || []).includes(body.status)) throw conflict(`A ${b.status.replace('_', ' ')} booking cannot become ${body.status.replace('_', ' ')}.`);
    await c.query('UPDATE bookings SET status = $2 WHERE id = $1', [id, body.status]);
    await history(c, b.tenant_id, id, b.status, body.status, req.user.id, body.note);
    let invoice = null;
    if (body.status === 'completed') {
      invoice = await invoiceFor(c, b);
      if (body.payment_method) {
        const paid = (await c.query(`SELECT COALESCE(sum(amount_pkr),0) s FROM payments WHERE booking_id = $1 AND kind IN ('advance','balance') AND status = 'succeeded'`, [id])).rows[0].s;
        const due = money(b.total_pkr - paid);
        if (due > 0) {
          if (!req.access.can('payment.record', b.branch_id)) throw forbidden('You cannot record payments.');
          await c.query(`INSERT INTO payments(tenant_id, branch_id, booking_id, amount_pkr, kind, method, status, provider_ref, recorded_by) VALUES ($1,$2,$3,$4,'balance',$5,'succeeded',$6,$7)`,
            [b.tenant_id, b.branch_id, id, due, body.payment_method, body.payment_method === 'cash' ? null : 'TX-' + id.slice(0, 10), req.user.id]);
        }
      }
    }
    if (body.status === 'no_show') {
      const pol = b.policy_snapshot?.no_show_policy;
      const adv = (await c.query(`SELECT COALESCE(sum(amount_pkr),0) s FROM payments WHERE booking_id = $1 AND kind = 'advance' AND status = 'succeeded'`, [id])).rows[0].s;
      if (pol === 'advance_refunded' && adv > 0) await refund(c, req, { ...b, status: 'no_show' }, adv, 'Advance refunded (no-show policy)');
    }
    if (['rejected'].includes(body.status) && b.membership_id) await c.query('UPDATE customer_memberships SET remaining_usage = remaining_usage + 1 WHERE id = $1 AND remaining_usage IS NOT NULL', [b.membership_id]);
    const cu = (await c.query('SELECT user_id, full_name FROM customers WHERE id = $1', [b.customer_id])).rows[0];
    if (body.status === 'checked_in') {
      const pu = (await c.query('SELECT user_id FROM staff_profiles WHERE id = $1', [b.professional_id])).rows[0];
      if (pu) await notify(c, b.tenant_id, { userId: pu.user_id, bookingId: id, event: 'customer_arrived', message: `${cu.full_name} has arrived and is waiting for you.` });
    }
    const msg = { checked_in: 'You are checked in. Please be seated.', in_service: 'Your service has started.', completed: 'Thank you for visiting! You can now rate your visit.', no_show: 'You were marked as a no-show for your appointment.', rejected: 'Your booking request was declined.', confirmed: 'Your booking is confirmed.' }[body.status];
    await notify(c, b.tenant_id, { userId: cu.user_id, customerId: b.customer_id, bookingId: id, event: 'booking_' + body.status, message: msg });
    return { id, status: body.status, invoice_no: invoice };
  }));
});

// ---------- cancel (customer: policy window; staff with booking.cancel: any time)
r.post('/:id/cancel', async (req, res) => {
  const id = uuid.parse(req.params.id);
  const { reason } = z.object({ reason: z.string().max(200).optional() }).parse(req.body || {});
  res.json(await req.db(async (c) => {
    const isCustomer = !req.access.isStaff && !req.access.isPlatform;
    const b = await loadFor(c, req, id, isCustomer ? 'customer' : 'booking.cancel');
    if (!['requested', 'pending_payment', 'confirmed', 'checked_in'].includes(b.status)) throw conflict('This booking can no longer be cancelled.');
    const hrs = (b.start_at - new Date()) / 3600e3;
    const win = b.policy_snapshot?.cancel_window_hrs ?? 0;
    const late = hrs < win;
    if (isCustomer && late) throw conflict(`Free cancellation closed ${win} hour${win === 1 ? '' : 's'} before the appointment. Please call the branch.`, { code: 'OUTSIDE_CANCEL_WINDOW' });
    await c.query(`UPDATE bookings SET status = 'cancelled', cancel_reason = $2 WHERE id = $1`, [id, reason || null]);
    await history(c, b.tenant_id, id, b.status, 'cancelled', req.user.id, reason || (isCustomer ? 'Cancelled by customer' : 'Cancelled by staff'));
    const adv = (await c.query(`SELECT COALESCE(sum(amount_pkr),0) s FROM payments WHERE booking_id = $1 AND kind = 'advance' AND status = 'succeeded'`, [id])).rows[0].s;
    let refunded = 0;
    if (adv > 0 && !late) { await refund(c, req, { ...b, status: 'cancelled' }, adv, 'Advance refunded'); refunded = adv; }
    if (b.membership_id) await c.query('UPDATE customer_memberships SET remaining_usage = remaining_usage + 1 WHERE id = $1 AND remaining_usage IS NOT NULL', [b.membership_id]);
    return { id, status: 'cancelled', refunded_pkr: refunded, late };
  }));
});

// ---------- reschedule (same services, new time and/or professional)
r.post('/:id/reschedule', async (req, res) => {
  const id = uuid.parse(req.params.id);
  const body = z.object({ start: z.string().datetime({ offset: true }), professional_id: uuid.nullish() }).parse(req.body);
  res.json(await req.db(async (c) => {
    const isCustomer = !req.access.isStaff && !req.access.isPlatform;
    const b = await loadFor(c, req, id, isCustomer ? 'customer' : 'booking.reschedule');
    if (!['pending_payment', 'confirmed', 'requested'].includes(b.status)) throw conflict('Only upcoming bookings can be rescheduled.');
    const win = b.policy_snapshot?.cancel_window_hrs ?? 0;
    if (isCustomer && (b.start_at - new Date()) / 3600e3 < win) throw conflict(`Changes close ${win} hours before the appointment.`, { code: 'OUTSIDE_CANCEL_WINDOW' });
    const items = (await c.query('SELECT service_id FROM booking_items WHERE booking_id = $1', [id])).rows.map((x) => x.service_id);
    const slot = await av.resolveSlot(c, { branchId: b.branch_id, serviceIds: items, start: body.start, professionalId: body.professional_id || b.professional_id, lead: isCustomer ? 30 : -30, online: isCustomer, ignoreBookingId: id });
    await c.query('UPDATE bookings SET start_at = $2, end_at = $3, professional_id = $4 WHERE id = $1', [id, slot.startDate, slot.endDate, slot.professional.id]);
    await c.query('UPDATE booking_items SET professional_id = $2 WHERE booking_id = $1', [id, slot.professional.id]);
    await history(c, b.tenant_id, id, b.status, b.status, req.user.id, 'Rescheduled to ' + slot.startDate.toISOString());
    return { id, start_at: slot.startDate, end_at: slot.endDate, professional_id: slot.professional.id };
  }));
});

// ---------- payments (mock gateway for online advance; manual recording for the desk)
r.post('/:id/pay-advance', async (req, res) => {
  const id = uuid.parse(req.params.id);
  const { outcome } = z.object({ outcome: z.enum(['success', 'fail']).default('success') }).parse(req.body || {});
  res.json(await req.db(async (c) => {
    const b = await loadFor(c, req, id, 'customer');
    if (b.status !== 'pending_payment') throw conflict('This booking is not waiting for payment.');
    if (b.hold_expires_at < new Date()) { await av.expireHolds(c); throw conflict('The payment hold has expired. Please book again.', { code: 'HOLD_EXPIRED' }); }
    const amount = money(b.total_pkr * (b.policy_snapshot.advance_percent || 0) / 100);
    const ref = 'MOCK-' + Math.random().toString(36).slice(2, 12).toUpperCase();
    if (outcome === 'fail') {
      await c.query(`INSERT INTO payments(tenant_id, branch_id, booking_id, amount_pkr, kind, method, status, provider_ref) VALUES ($1,$2,$3,$4,'advance','online_gateway','failed',$5)`, [b.tenant_id, b.branch_id, id, amount, ref]);
      throw new HttpError(402, 'Payment was declined. Your slot is held until the timer ends; please try again.', { code: 'PAYMENT_FAILED' });
    }
    await c.query(`INSERT INTO payments(tenant_id, branch_id, booking_id, amount_pkr, kind, method, status, provider_ref) VALUES ($1,$2,$3,$4,'advance','online_gateway','succeeded',$5)`, [b.tenant_id, b.branch_id, id, amount, ref]);
    await c.query(`UPDATE bookings SET status = 'confirmed', hold_expires_at = NULL WHERE id = $1`, [id]);
    await history(c, b.tenant_id, id, 'pending_payment', 'confirmed', req.user.id, 'Advance paid online');
    const cu = (await c.query('SELECT user_id FROM customers WHERE id = $1', [b.customer_id])).rows[0];
    await notify(c, b.tenant_id, { userId: cu.user_id, customerId: b.customer_id, bookingId: id, event: 'booking_confirmed', message: 'Advance received. Your appointment is confirmed.' });
    return { id, status: 'confirmed', paid_pkr: amount, provider_ref: ref };
  }));
});

r.post('/:id/payments', need('payment.record'), async (req, res) => {
  const id = uuid.parse(req.params.id);
  const body = z.object({ amount_pkr: z.number().positive(), method: z.enum(['cash', 'card', 'bank_transfer', 'online_gateway', 'other']), kind: z.enum(['advance', 'balance']).default('balance') }).parse(req.body);
  res.status(201).json(await req.db(async (c) => {
    const b = await loadFor(c, req, id, 'payment.record');
    if (['cancelled', 'rejected'].includes(b.status)) throw conflict('This booking is closed.');
    const paid = (await c.query(`SELECT COALESCE(sum(amount_pkr),0) s FROM payments WHERE booking_id = $1 AND kind IN ('advance','balance') AND status = 'succeeded'`, [id])).rows[0].s;
    if (paid + body.amount_pkr > b.total_pkr + 0.001) throw bad(`Amount exceeds the balance due (PKR ${money(b.total_pkr - paid)}).`);
    const p = (await c.query(`INSERT INTO payments(tenant_id, branch_id, booking_id, amount_pkr, kind, method, status, provider_ref, recorded_by) VALUES ($1,$2,$3,$4,$5,$6,'succeeded',$7,$8) RETURNING *`,
      [b.tenant_id, b.branch_id, id, body.amount_pkr, body.kind, body.method, body.method === 'cash' ? null : 'TX-' + Math.random().toString(36).slice(2, 10).toUpperCase(), req.user.id])).rows[0];
    if (b.status === 'pending_payment' && body.kind === 'advance') { await c.query(`UPDATE bookings SET status = 'confirmed', hold_expires_at = NULL WHERE id = $1`, [id]); await history(c, b.tenant_id, id, 'pending_payment', 'confirmed', req.user.id, 'Advance recorded at desk'); }
    await audit(c, req, 'payment.recorded', 'booking', id, { amount: body.amount_pkr, method: body.method });
    return p;
  }));
});

r.post('/:id/refund', need('payment.refund'), async (req, res) => {
  const id = uuid.parse(req.params.id);
  const body = z.object({ amount_pkr: z.number().positive(), reason: z.string().max(200).optional() }).parse(req.body);
  res.status(201).json(await req.db(async (c) => {
    const b = await loadFor(c, req, id, 'payment.refund');
    const paid = (await c.query(`SELECT COALESCE(sum(amount_pkr) FILTER (WHERE kind IN ('advance','balance') AND status IN ('succeeded','refunded','partially_refunded')),0) - COALESCE(sum(amount_pkr) FILTER (WHERE kind = 'refund' AND status = 'succeeded'),0) AS s FROM payments WHERE booking_id = $1`, [id])).rows[0].s;
    if (body.amount_pkr > paid + 0.001) throw bad(`Refund exceeds the amount paid (PKR ${paid}).`);
    await refund(c, req, b, body.amount_pkr, body.reason || 'Refund issued');
    await audit(c, req, 'payment.refunded', 'booking', id, { amount: body.amount_pkr, reason: body.reason });
    return { id, refunded_pkr: body.amount_pkr };
  }));
});

module.exports = r;
