// Price of a booking: list prices, then the customer's package, then a salon offer.
// A package and an offer never stack; the customer gets whichever is cheaper (FR-MEM-04, FR-OFF-02).
const { bad } = require('../../errors');
const round2 = (n) => Math.round(n * 100) / 100;

async function activeMembership(c, customerId, today, lock) {
  const m = (await c.query(`SELECT m.*, p.tier, p.includes_premium, p.no_advance FROM customer_memberships m LEFT JOIN membership_plans p ON p.plan_id=m.plan_id
    WHERE m.customer_id=$1 AND m.status='Active' AND $2::date BETWEEN m.start_date AND m.end_date ORDER BY m.end_date DESC LIMIT 1 ${lock ? 'FOR UPDATE OF m' : ''}`, [customerId, today])).rows[0];
  if (!m) return null;
  m.items = m.plan_id ? [] : (await c.query('SELECT service_id, quantity FROM custom_package_items WHERE membership_id=$1', [m.membership_id])).rows;
  return m;
}

function applyMembership(m, services) {
  if (!m) return null;
  const lines = [];
  let usesVisit = false;
  const left = new Map(m.items.map((i) => [i.service_id, i.quantity]));
  const hasVisit = m.visits_left === null || m.visits_left > 0;
  for (const s of services) {
    const list = Number(s.price);
    let covered = false;
    if (m.plan_id) covered = hasVisit && (s.is_standard || m.includes_premium);
    else if ((left.get(s.service_id) || 0) > 0) { covered = true; left.set(s.service_id, left.get(s.service_id) - 1); }
    const price = covered ? 0 : round2(list * (100 - m.discount_percent) / 100);
    if (covered && m.plan_id) usesVisit = true;
    lines.push({ service_id: s.service_id, list_price: list, price, covered });
  }
  const benefit = lines.some((l) => l.covered || l.price < l.list_price);
  return { lines, total: round2(lines.reduce((a, l) => a + l.price, 0)), usesVisit, benefit };
}

async function findOffer(c, today, subtotal, code) {
  const rows = (await c.query(`SELECT * FROM offers WHERE is_active AND $1::date BETWEEN valid_from AND valid_to AND min_amount <= $2 AND ($3::text IS NULL OR upper(code)=upper($3) ) AND ($3::text IS NOT NULL OR code IS NULL)`, [today, subtotal, code || null])).rows;
  if (code && !rows.length) {
    const any = (await c.query('SELECT 1 FROM offers WHERE upper(code)=upper($1) AND is_active', [code])).rowCount;
    throw bad(any ? 'This offer code is not valid for today or for this amount.' : 'This offer code does not exist.', { code: 'BAD_OFFER' });
  }
  const worth = (o) => (o.discount_type === 'percent' ? subtotal * Number(o.value) / 100 : Math.min(Number(o.value), subtotal));
  rows.sort((a, b) => worth(b) - worth(a));
  return rows[0] ? { offer: rows[0], discount: round2(worth(rows[0])) } : null;
}

async function priceBooking(c, ctx, { customerId, services, offerCode, lock = false }) {
  const subtotal = round2(services.reduce((a, s) => a + Number(s.price), 0));
  const features = ctx.features || {};
  const m = features.memberships ? await activeMembership(c, customerId, ctx.today, lock) : null;
  const mem = applyMembership(m, services);
  const off = await findOffer(c, ctx.today, subtotal, offerCode);
  const offerTotal = off ? round2(subtotal - off.discount) : subtotal;
  let kind = 'none', lines = services.map((s) => ({ service_id: s.service_id, list_price: Number(s.price), price: Number(s.price), covered: false })), total = subtotal, note = null;
  if (mem?.benefit && (!off || mem.total <= offerTotal)) { kind = 'membership'; lines = mem.lines; total = mem.total; if (offerCode) note = 'Your package gives a better price, so the offer code was not used.'; }
  else if (off) {
    kind = 'offer'; total = offerTotal;
    // spread the discount over the lines so each item shows what was really charged
    let left = off.discount;
    lines = lines.map((l, i) => { const d = i === lines.length - 1 ? left : round2(off.discount * l.list_price / subtotal); left = round2(left - d); return { ...l, price: round2(l.list_price - d) }; });
    if (m && mem?.benefit) note = 'The offer gives a better price than your package for this booking.';
  }
  return {
    subtotal, total, discount: round2(subtotal - total), lines, kind, note,
    membership: kind === 'membership' ? { id: m.membership_id, tier: m.tier || 'Custom', uses_visit: mem.usesVisit, visits_left: m.visits_left, no_advance: !!m.no_advance, items: m.items } : null,
    offer: kind === 'offer' ? { id: off.offer.offer_id, title: off.offer.title } : null,
  };
}

// Takes the visit (or custom item) used by a booking
async function consume(c, tenantId, bookingId, pr) {
  const m = pr.membership; if (!m) return;
  if (m.uses_visit) {
    if (m.visits_left !== null) await c.query('UPDATE customer_memberships SET visits_left = visits_left - 1 WHERE membership_id=$1', [m.id]);
    await c.query('INSERT INTO membership_usage(tenant_id,membership_id,booking_id) VALUES ($1,$2,$3)', [tenantId, m.id, bookingId]);
  } else if (m.items.length && pr.lines.some((l) => l.covered)) {
    for (const l of pr.lines.filter((x) => x.covered)) await c.query('UPDATE custom_package_items SET quantity = quantity - 1 WHERE membership_id=$1 AND service_id=$2', [m.id, l.service_id]);
    await c.query('INSERT INTO membership_usage(tenant_id,membership_id,booking_id) VALUES ($1,$2,$3)', [tenantId, m.id, bookingId]);
  }
}

// A cancelled or expired booking gives its visit back
async function restoreUse(c, bookingId) {
  const u = (await c.query('DELETE FROM membership_usage WHERE booking_id=$1 RETURNING membership_id', [bookingId])).rows[0];
  if (!u) return;
  const m = (await c.query('SELECT plan_id FROM customer_memberships WHERE membership_id=$1', [u.membership_id])).rows[0];
  if (m?.plan_id) await c.query('UPDATE customer_memberships SET visits_left = visits_left + 1 WHERE membership_id=$1 AND visits_left IS NOT NULL', [u.membership_id]);
  else await c.query('UPDATE custom_package_items i SET quantity = quantity + 1 FROM booking_items bi WHERE bi.booking_id=$1 AND bi.covered_by_package AND i.membership_id=$2 AND i.service_id=bi.service_id', [bookingId, u.membership_id]);
}
module.exports = { priceBooking, consume, restoreUse, round2 };
