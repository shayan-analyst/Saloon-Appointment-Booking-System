const { api, login, PW } = require('./helpers');
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.ADMIN_DATABASE_URL });
afterAll(() => pool.end());

const D = (n) => `2034-07-${String(n).padStart(2, '0')}`;
const A = (method, url, o = {}) => api(method, url, { tenant: 'salon-a', ...o });
let owner, sana, ali, svc = {}, seq = 0;
async function newCustomer(name) {
  seq += 1;
  const r = await A('post', '/api/auth/register', { body: { name, email: `lc${seq}@life.test`, phone: `0346-88000${seq}${seq}`, password: PW } });
  return { token: r.body.token, id: r.body.user.id };
}
beforeAll(async () => {
  owner = await login('salon-a', 'owner.a@salon-a.test'); sana = await login('salon-a', 'sana@salon-a.test'); ali = await login('salon-a', 'ali@salon-a.test');
  svc = Object.fromEntries((await A('get', '/api/services', { token: owner })).body.services.map((s) => [s.name, s.id]));
});
const book = (token, ids, date, time, extra = {}) => A('post', '/api/bookings', { token, body: { service_ids: ids, date, time, barber_id: 'auto', ...extra } });

describe('changing a booking (FR-UPD)', () => {
  test('customer moves a booking; the old slot is freed; clashes are refused', async () => {
    const c1 = await newCustomer('Mover One'), c2 = await newCustomer('Mover Two');
    const b1 = await book(c1.token, [svc.Haircut], D(1), '12:00');
    const bar = b1.body.booking.barber.id;
    const mv = await A('post', `/api/bookings/${b1.body.booking.id}/reschedule`, { token: c1.token, body: { date: D(1), time: '15:00' } });
    expect(mv.status).toBe(200);
    expect(mv.body.booking).toMatchObject({ date: D(1), start: '15:00' });
    // the old 12:00 slot is free again for the same barber
    const again = await A('post', '/api/bookings', { token: c2.token, body: { service_ids: [svc.Haircut], date: D(1), time: '12:00', barber_id: bar } });
    expect(again.status).toBe(201);
    // moving onto that barber's 12:00 booking is refused and leaves the booking where it was
    const clash = await A('post', `/api/bookings/${b1.body.booking.id}/reschedule`, { token: c1.token, body: { date: D(1), time: '12:00', barber_id: bar } });
    expect(clash.status).toBe(409);
    expect((await A('get', `/api/bookings/${b1.body.booking.id}`, { token: c1.token })).body.booking.start).toBe('15:00');
    // another customer cannot touch it
    expect((await A('post', `/api/bookings/${b1.body.booking.id}/reschedule`, { token: c2.token, body: { date: D(2), time: '10:00' } })).status).toBe(404);
    const note = (await A('get', '/api/notifications', { token: c1.token })).body.notifications;
    expect(note.some((n) => n.type === 'booking_changed')).toBe(true);
  });
  test('too late to change inside the cancellation window', async () => {
    const c = await newCustomer('Late Changer');
    const b = await book(c.token, [svc.Haircut], D(3), '12:00');
    await pool.query("UPDATE bookings SET start_time = now() + interval '1 hour', end_time = now() + interval '90 minutes' WHERE booking_id=$1", [b.body.booking.id]);
    const r = await A('post', `/api/bookings/${b.body.booking.id}/reschedule`, { token: c.token, body: { date: D(3), time: '16:00' } });
    expect(r.status).toBe(409);
    expect(r.body.code).toBe('TOO_LATE');
  });
});

describe('customer feedback (FR-FDB)', () => {
  test('only completed visits can be rated, once; the owner sees ratings per barber', async () => {
    const c = await newCustomer('Happy Customer');
    const b = await book(c.token, [svc.Haircut], D(4), '11:00');
    const id = b.body.booking.id;
    expect((await A('post', '/api/feedback', { token: c.token, body: { booking_id: id, service_rating: 5, barber_rating: 5 } })).status).toBe(409); // not completed yet
    await pool.query("UPDATE bookings SET status='Completed' WHERE booking_id=$1", [id]);
    const ok = await A('post', '/api/feedback', { token: c.token, body: { booking_id: id, service_rating: 5, barber_rating: 4, comment: 'Clean fade, on time' } });
    expect(ok.status).toBe(201);
    expect((await A('post', '/api/feedback', { token: c.token, body: { booking_id: id, service_rating: 1, barber_rating: 1 } })).status).toBe(409); // once only
    expect((await A('post', '/api/feedback', { token: c.token, body: { booking_id: id, service_rating: 9, barber_rating: 4 } })).status).toBe(400);
    expect((await A('get', '/api/feedback/mine', { token: c.token })).body.rated).toContain(id);
    const other = await newCustomer('Other Customer');
    expect((await A('post', '/api/feedback', { token: other.token, body: { booking_id: id, service_rating: 1, barber_rating: 1 } })).status).toBe(404);
    const all = (await A('get', '/api/feedback', { token: owner })).body;
    expect(all.feedback[0]).toMatchObject({ customer: 'Happy Customer', service_rating: 5, barber_rating: 4 });
    expect(all.per_barber.length).toBeGreaterThan(0);
    expect((await A('get', '/api/feedback', { token: c.token })).status).toBe(403);
    expect((await A('get', '/api/feedback', { token: ali })).status).toBe(403); // barbers do not see feedback lists
  });
  test('a salon whose plan has no feedback gets a clear refusal', async () => {
    const r = await api('post', '/api/feedback', { token: await login('salon-b', 'salon-b.customer.a@example.test'), tenant: 'salon-b', body: { booking_id: 1, service_rating: 5, barber_rating: 5 } });
    expect([403, 404]).toContain(r.status);
  });
});
