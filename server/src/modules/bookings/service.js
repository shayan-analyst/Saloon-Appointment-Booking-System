// Booking creation shared by online and walk-in flows, plus the status changes (FR-BKG, FR-AVL, FR-CAN, FR-BRB)
const { bad, conflict, forbidden } = require('../../errors');
const A = require('./availability');
const { notify, staffIds } = require('../notifications/service');
const { getBooking } = require('./queries');
const P = require('./pricing');

const round2 = (n) => Math.round(n * 100) / 100;
const nice = (b) => `${b.local_date} ${b.local_start}-${b.local_end}`;
const svcNames = (b) => b.services.map((s) => s.name).join(', ');

async function loadServices(c, ids) {
  const uniq = [...new Set(ids)];
  const r = (await c.query('SELECT * FROM services WHERE service_id = ANY($1::int[]) AND is_active', [uniq])).rows;
  if (r.length !== uniq.length) throw bad('One or more services are not available at this salon.');
  return uniq.map((id) => r.find((x) => x.service_id === id));
}

// Finds a barber for [start, start+dur) or explains why not (FR-AVL-02, FR-AVL-03, FR-BKG-04..06)
async function pickBarber(c, ctx, { barber, date, startMin, dur, serviceIds, branchId }) {
  const eligible = await A.eligibleBarbers(c, serviceIds, branchId);
  const ids = eligible.map((b) => b.id);
  const days = await A.computeDay(c, ctx, date, ids);
  const freeNow = eligible.filter((b) => A.fitsAt(days.get(b.id), startMin, dur));
  const altTimes = (id) => A.slotsOf(days.get(id), dur).filter((s) => s >= startMin).slice(0, 5).map(A.fmt);
  if (barber === 'auto') {
    if (!freeNow.length) {
      const all = [...new Set(ids.flatMap((id) => A.slotsOf(days.get(id), dur)))].sort((a, b) => a - b).filter((s) => s >= startMin).slice(0, 6).map(A.fmt);
      const reason = ids.length ? A.reasonFor(days.get(ids[0]), startMin, dur, ctx, date) : 'NO_SKILL';
      throw conflict(ids.length ? (A.MESSAGES[reason] || 'No barber is free at that time. Please pick another time.') : 'No barber can do all of these services.', { code: ids.length ? 'NO_BARBER_FREE' : 'NO_SKILL', alternative_times: all });
    }
    freeNow.sort((a, b) => days.get(a.id).count - days.get(b.id).count || a.id - b.id); // least busy first
    return freeNow[0];
  }
  const chosen = eligible.find((b) => b.id === barber);
  if (!chosen) {
    const row = (await c.query("SELECT branch_id FROM users WHERE user_id=$1 AND role='Barber' AND status='Active'", [barber])).rows[0];
    if (row && branchId && row.branch_id !== branchId) throw bad('This barber works at a different branch.', { code: 'OTHER_BRANCH' });
    throw row ? conflict('This barber does not offer all the selected services.', { code: 'NO_SKILL', other_barbers: eligible }) : bad('Barber not found.');
  }
  const day = days.get(barber);
  if (A.fitsAt(day, startMin, dur)) return chosen;
  const reason = A.reasonFor(day, startMin, dur, ctx, date);
  const booked = reason === 'BARBER_BUSY' ? day.busy.map(([a, b]) => `${A.fmt(a)} to ${A.fmt(b)}`) : [];
  const msg = reason === 'BARBER_BUSY' ? `${chosen.name} is booked ${booked.join(', ')}. Choose another barber or change the time.` : (A.MESSAGES[reason] || 'That time is not available.');
  throw conflict(msg, { code: reason, booked_ranges: booked, other_barbers: freeNow, alternative_times: altTimes(barber) });
}

async function earliestStart(c, ctx, { barber, date, dur, serviceIds, branchId }) {
  const eligible = await A.eligibleBarbers(c, serviceIds, branchId);
  const ids = barber === 'auto' ? eligible.map((b) => b.id) : [barber];
  const days = await A.computeDay(c, ctx, date, ids);
  const from = date === ctx.today ? Math.ceil(ctx.nowMin / 5) * 5 : 0;
  for (let s = from; s < 1440; s += 5) if (ids.some((id) => days.get(id) && A.fitsAt(days.get(id), s, dur))) return s;
  throw conflict('No free time left today for these services.', { code: 'NO_BARBER_FREE' });
}

async function createBooking(c, ctx, tenantId, o) {
  await A.releaseExpiredHolds(c);
  const services = await loadServices(c, o.serviceIds);
  const dur = services.reduce((a, s) => a + s.duration_min, 0);
  let startMin = o.time ? A.toMin(o.time) : await earliestStart(c, ctx, { barber: o.barber, date: o.date, dur, serviceIds: services.map((s) => s.service_id), branchId: o.branchId });
  if (o.source === 'online' && startMin % 5) throw bad('Start time must be on a 5-minute mark.');
  const barber = await pickBarber(c, ctx, { barber: o.barber, date: o.date, startMin, dur, serviceIds: services.map((s) => s.service_id), branchId: o.branchId });

  const pr = await P.priceBooking(c, ctx, { customerId: o.customerId, services, offerCode: o.offerCode, lock: true });
  const total = pr.total;
  const st = ctx.settings, f = ctx.features;
  const advanceOn = !!(f.advance_payment && st.advance_required) && !(pr.membership?.no_advance) && total > 0;
  let advance = false;
  if (o.source === 'online') {
    if (o.pay === 'advance') { if (!f.advance_payment) throw bad('This salon does not take advance payments.'); advance = true; }
    else if (o.pay === 'pay_at_salon') { if (advanceOn) throw bad(`This salon needs a ${st.advance_percent}% advance to confirm online bookings.`, { code: 'ADVANCE_REQUIRED' }); }
    else advance = advanceOn;
  }
  if (total === 0) advance = false;
  const snapshot = { advance_required: advanceOn, advance_percent: st.advance_percent, cancel_window_hrs: st.cancel_window_hrs, no_show_policy: st.no_show_policy, slot_hold_min: st.slot_hold_min };
  const ins = await c.query(`INSERT INTO bookings(tenant_id,branch_id,customer_id,barber_id,created_by,source,assign_mode,start_time,end_time,status,total_amount,hold_expires_at,policy_snapshot,membership_id,offer_id)
    VALUES ($1,$15,$2,$3,$4,$5,$6, ($7::date + $8::time) AT TIME ZONE $9, (($7::date + $8::time) AT TIME ZONE $9) + ($10 || ' minutes')::interval, $11::varchar, $12, CASE WHEN $11::varchar='Pending Payment' THEN now() + ($13 || ' minutes')::interval END, $14, $16, $17) RETURNING booking_id`,
    [tenantId, o.customerId, barber.id, o.createdBy, o.source, o.barber === 'auto' ? 'auto' : 'manual', o.date, A.fmt(startMin), ctx.tz, String(dur), advance ? 'Pending Payment' : 'Confirmed', total, String(st.slot_hold_min), snapshot, barber.branch_id, pr.membership?.id ?? null, pr.offer?.id ?? null]);
  const id = ins.rows[0].booking_id;
  for (const l of pr.lines) await c.query('INSERT INTO booking_items(tenant_id,booking_id,service_id,price,covered_by_package) VALUES ($1,$2,$3,$4,$5)', [tenantId, id, l.service_id, l.price, l.covered]);
  await c.query('INSERT INTO invoices(tenant_id,booking_id,subtotal,discount,total) VALUES ($1,$2,$3,$4,$5)', [tenantId, id, pr.subtotal, pr.discount, total]);
  await P.consume(c, tenantId, id, pr);
  const b = await getBooking(c, id);
  if (!advance) await announceConfirmed(c, tenantId, ctx, b);
  return { booking: b, pricing: { subtotal: pr.subtotal, discount: pr.discount, total, kind: pr.kind, note: pr.note }, advance_due: advance ? round2(total * st.advance_percent / 100) : 0 };
}

// FR-NTF-01, 02: customer confirmation (email) and barber notice (services only)
async function announceConfirmed(c, tenantId, ctx, b) {
  const email = !!(ctx.features.email_notifications && b.customer_email);
  if (b.customer_has_account || email) {
    await notify(c, tenantId, b.customer_id, 'booking_confirmed', `Your booking #${b.booking_id} is confirmed: ${nice(b)} with ${b.barber_name}. Services: ${svcNames(b)}.`, { email });
  }
  await notify(c, tenantId, b.barber_id, 'booking_new', `New booking #${b.booking_id}: ${b.customer_name}, ${nice(b)}. Services: ${svcNames(b)}.`);
}

async function recordPayment(c, tenantId, bookingId, { amount, method, type, status = 'Paid', reference = null }) {
  await c.query('INSERT INTO payments(tenant_id,booking_id,amount,method,type,status,reference) VALUES ($1,$2,$3,$4,$5,$6,$7)', [tenantId, bookingId, amount, method, type, status, reference]);
  if (type === 'advance' && status === 'Paid') await c.query('UPDATE bookings SET advance_paid = advance_paid + $2 WHERE booking_id=$1', [bookingId, amount]);
}

// Moves a Pending Payment booking to Confirmed after the advance has been paid
async function confirmAfterAdvance(c, tenantId, ctx, bookingId) {
  await c.query("UPDATE bookings SET status='Confirmed', hold_expires_at=NULL WHERE booking_id=$1 AND status='Pending Payment'", [bookingId]);
  await announceConfirmed(c, tenantId, ctx, await getBooking(c, bookingId));
}

async function cancelBooking(c, ctx, tenantId, b, actor) {
  const okStatus = actor.role === 'Customer' ? ['Pending Payment', 'Confirmed'] : ['Pending Payment', 'Confirmed', 'Waiting'];
  if (!okStatus.includes(b.status)) throw conflict(`A booking that is ${b.status} cannot be cancelled.`);
  const snap = b.policy_snapshot || {};
  const hoursLeft = (new Date(b.start_time) - Date.now()) / 3_600_000;
  const free = hoursLeft >= (snap.cancel_window_hrs ?? 0);
  const paid = Number(b.paid_total);
  const refund = paid > 0 && (free || snap.no_show_policy !== 'advance_kept') ? paid : 0;
  if (refund > 0) { await recordPayment(c, tenantId, b.booking_id, { amount: refund, method: 'online', type: 'refund', reference: 'refund-on-cancel' }); await c.query('UPDATE bookings SET advance_paid=0 WHERE booking_id=$1', [b.booking_id]); }
  await c.query("UPDATE bookings SET status='Cancelled', hold_expires_at=NULL WHERE booking_id=$1", [b.booking_id]);
  await P.restoreUse(c, b.booking_id);
  const msg = `Booking #${b.booking_id} (${nice(b)}) was cancelled.${refund ? ` Refund: Rs ${refund}.` : paid ? ' The advance is kept as per the salon policy.' : ''}`;
  const email = !!(ctx.features.email_notifications && b.customer_email);
  if (b.customer_has_account || email) await notify(c, tenantId, b.customer_id, 'booking_cancelled', msg, { email });
  await notify(c, tenantId, b.barber_id, 'booking_cancelled', `Booking #${b.booking_id} (${nice(b)}, ${b.customer_name}) was cancelled.`);
  for (const id of await staffIds(c)) await notify(c, tenantId, id, 'booking_cancelled', msg);
  return { refund, free_cancellation: free };
}

// Moves a booking to another day, time or barber (FR-UPD-01). The old slot is released while the new one is checked.
async function rescheduleBooking(c, ctx, tenantId, b, actor, { date, time, barber }) {
  const okStatus = actor.role === 'Customer' ? ['Pending Payment', 'Confirmed'] : ['Pending Payment', 'Confirmed', 'Waiting'];
  if (!okStatus.includes(b.status)) throw conflict(`A booking that is ${b.status} cannot be changed.`);
  const snap = b.policy_snapshot || {};
  const hoursLeft = (new Date(b.start_time) - Date.now()) / 3_600_000;
  if (actor.role === 'Customer' && hoursLeft < (snap.cancel_window_hrs ?? 0)) throw conflict(`Bookings can only be changed up to ${snap.cancel_window_hrs} hours before the start time.`, { code: 'TOO_LATE' });
  const startMin = A.toMin(time);
  if (startMin % 5) throw bad('Start time must be on a 5-minute mark.');
  const serviceIds = b.services.map((x) => x.id);
  const dur = b.services.reduce((a, x) => a + x.duration_min, 0);
  const prev = b.status;
  await c.query("UPDATE bookings SET status='Cancelled' WHERE booking_id=$1", [b.booking_id]); // frees its own slot for the check; rolled back on failure
  const chosen = await pickBarber(c, ctx, { barber: barber ?? b.barber_id, date, startMin, dur, serviceIds, branchId: barber === 'auto' ? b.branch_id : null });
  await c.query(`UPDATE bookings SET status=$2, barber_id=$3, branch_id=$4, start_time=($5::date + $6::time) AT TIME ZONE $7,
      end_time=(($5::date + $6::time) AT TIME ZONE $7) + ($8 || ' minutes')::interval WHERE booking_id=$1`, [b.booking_id, prev, chosen.id, chosen.branch_id, date, A.fmt(startMin), ctx.tz, String(dur)]);
  const nb = await getBooking(c, b.booking_id);
  const msg = `Booking #${b.booking_id} moved from ${nice(b)} to ${nice(nb)} with ${nb.barber_name}.`;
  const email = !!(ctx.features.email_notifications && nb.customer_email);
  if (nb.customer_has_account || email) await notify(c, tenantId, nb.customer_id, 'booking_changed', msg, { email });
  await notify(c, tenantId, nb.barber_id, 'booking_changed', `New time: ${nice(nb)} (${nb.customer_name}, ${svcNames(nb)}).`);
  if (b.barber_id !== nb.barber_id) await notify(c, tenantId, b.barber_id, 'booking_changed', `Booking #${b.booking_id} (${nice(b)}) was moved to another barber.`);
  for (const id of await staffIds(c)) await notify(c, tenantId, id, 'booking_changed', msg);
  return nb;
}

async function markNoShow(c, ctx, tenantId, b) {
  if (!['Confirmed', 'Waiting'].includes(b.status)) throw conflict(`A booking that is ${b.status} cannot be marked as no-show.`);
  if (new Date(b.start_time) > new Date()) throw conflict('The appointment time has not started yet.');
  const snap = b.policy_snapshot || {};
  const paid = Number(b.paid_total);
  const refund = paid > 0 && snap.no_show_policy === 'advance_refunded' ? paid : 0;
  if (refund) { await recordPayment(c, tenantId, b.booking_id, { amount: refund, method: 'online', type: 'refund', reference: 'refund-no-show' }); await c.query('UPDATE bookings SET advance_paid=0 WHERE booking_id=$1', [b.booking_id]); }
  await c.query("UPDATE bookings SET status='No-show' WHERE booking_id=$1", [b.booking_id]);
  return { refund, advance_kept: paid > 0 && !refund, warning_only: snap.no_show_policy === 'warning_only' };
}

async function setStatus(c, id, from, to) {
  const r = await c.query('UPDATE bookings SET status=$3 WHERE booking_id=$1 AND status=$2 RETURNING booking_id', [id, from, to]);
  if (!r.rowCount) throw conflict(`This booking must be ${from} first.`);
}
module.exports = { loadServices, createBooking, pickBarber, recordPayment, confirmAfterAdvance, cancelBooking, rescheduleBooking, markNoShow, setStatus, announceConfirmed, round2, nice, svcNames };
