const { notFound } = require('../../errors');
const BOOKING_SQL = `SELECT b.*, cu.name AS customer_name, cu.phone AS customer_phone, cu.email AS customer_email, (cu.password_hash IS NOT NULL) AS customer_has_account, ba.name AS barber_name, br.name AS branch_name,
  to_char(b.start_time AT TIME ZONE ts.timezone,'YYYY-MM-DD') AS local_date, to_char(b.start_time AT TIME ZONE ts.timezone,'HH24:MI') AS local_start, to_char(b.end_time AT TIME ZONE ts.timezone,'HH24:MI') AS local_end,
  COALESCE((SELECT json_agg(json_build_object('id',s.service_id,'name',s.name,'duration_min',s.duration_min,'price',bi.price,'covered',bi.covered_by_package) ORDER BY bi.item_id) FROM booking_items bi JOIN services s ON s.service_id=bi.service_id WHERE bi.booking_id=b.booking_id),'[]'::json) AS services,
  COALESCE((SELECT sum(CASE WHEN p.type='refund' THEN -p.amount ELSE p.amount END) FROM payments p WHERE p.booking_id=b.booking_id AND p.status='Paid'),0) AS paid_total
  FROM bookings b JOIN users cu ON cu.user_id=b.customer_id JOIN users ba ON ba.user_id=b.barber_id JOIN branches br ON br.branch_id=b.branch_id JOIN tenant_settings ts ON ts.tenant_id=b.tenant_id`;

const getBooking = async (c, id) => (await c.query(`${BOOKING_SQL} WHERE b.booking_id=$1`, [id])).rows[0];
async function mustGet(c, id) { const b = await getBooking(c, id); if (!b) throw notFound('Booking not found.'); return b; }

// Barbers get names, time and services only: no prices, no payment figures (FR-BRB-04)
function toDto(b, role) {
  const dto = {
    id: b.booking_id, status: b.status, source: b.source, assign_mode: b.assign_mode, date: b.local_date, start: b.local_start, end: b.local_end,
    barber: { id: b.barber_id, name: b.barber_name }, branch: { id: b.branch_id, name: b.branch_name }, customer: { id: b.customer_id, name: b.customer_name },
    services: b.services.map((s) => (role === 'Barber' ? { id: s.id, name: s.name, duration_min: s.duration_min } : { id: s.id, name: s.name, duration_min: s.duration_min, price: Number(s.price), covered_by_package: !!s.covered })),
  };
  if (role !== 'Barber') {
    const total = Number(b.total_amount), paid = Number(b.paid_total);
    Object.assign(dto, { total_amount: total, advance_paid: Number(b.advance_paid), paid_total: paid, balance: Math.max(0, total - paid), hold_expires_at: b.hold_expires_at });
    dto.customer.phone = b.customer_phone; dto.customer.email = b.customer_email;
  }
  return dto;
}
module.exports = { BOOKING_SQL, getBooking, mustGet, toDto };
