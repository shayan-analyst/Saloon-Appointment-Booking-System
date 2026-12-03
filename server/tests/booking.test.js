const { api, login } = require('./helpers');
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.ADMIN_DATABASE_URL }); // superuser: sets up near-now rows RLS-free
afterAll(() => pool.end());

let ownerA, sana, ali, bilal, custA, custA2, ownerB, custB;
let svcA = {}, svcB = {}, barbers = {};
const D = (n) => `2032-03-${String(n).padStart(2, '0')}`; // Mon 1 Mar 2032 onwards, far in the future
const A = (method, url, o = {}) => api(method, url, { tenant: 'salon-a', ...o });
const idsOf = async (token, tenant) => Object.fromEntries((await api('get', '/api/services', { token, tenant })).body.services.map((s) => [s.name, s.id]));

beforeAll(async () => {
  ownerA = await login('salon-a', 'owner.a@salon-a.test');
  sana = await login('salon-a', 'sana@salon-a.test');
  ali = await login('salon-a', 'ali@salon-a.test');
  bilal = await login('salon-a', 'bilal@salon-a.test');
  custA = await login('salon-a', 'salon-a.customer.a@example.test');
  custA2 = await login('salon-a', 'salon-a.customer.b@example.test');
  ownerB = await login('salon-b', 'owner.b@salon-b.test');
  custB = await login('salon-b', 'salon-b.customer.a@example.test');
  svcA = await idsOf(ownerA, 'salon-a');
  svcB = await idsOf(ownerB, 'salon-b');
  for (const s of (await A('get', '/api/staff', { token: ownerA })).body.staff) barbers[s.name] = s.id;
});

describe('availability (FR-AVL)', () => {
  test('slots respect shop hours and the barber break', async () => {
    const r = await A('get', `/api/availability?date=${D(2)}&service_ids=${svcA.Haircut}`, { token: custA });
    expect(r.status).toBe(200);
    const t = r.body.slots.map((s) => s.time);
    expect(t[0]).toBe('10:00');
    expect(t).not.toContain('14:00'); // break 14:00-14:30
    expect(t).not.toContain('21:00');
    expect(t).toContain('14:30');
  });
  test('a closed day says why', async () => {
    const r = await api('get', `/api/availability?date=${D(7)}&service_ids=${svcB.Haircut}`, { token: custB, tenant: 'salon-b' }); // Sunday
    expect(r.body.slots).toEqual([]);
    expect(r.body.closed_reason).toBe('CLOSED');
  });
  test('past dates are refused with a reason', async () => {
    const r = await A('get', `/api/availability?date=2020-01-01&service_ids=${svcA.Haircut}`, { token: custA });
    expect(r.body.slots).toEqual([]);
    expect(r.body.closed_reason).toBe('PAST');
  });
  test('Hair colour is only offered by barbers who have it', async () => {
    const r = await A('get', `/api/availability?date=${D(2)}&service_ids=${svcA['Hair colour']}`, { token: custA });
    const names = new Set(r.body.slots.flatMap((s) => s.barbers.map((b) => b.name)));
    expect(names.has('Bilal')).toBe(false);
    expect(names.has('Ali') || names.has('Hamza')).toBe(true);
  });
});

describe('online booking and advance payment (FR-BKG, FR-PAY)', () => {
  let held;
  test('salon with advance rule holds the slot as Pending Payment', async () => {
    const r = await A('post', '/api/bookings', { token: custA, body: { service_ids: [svcA.Haircut], date: D(3), time: '11:00' } });
    expect(r.status).toBe(201);
    held = r.body.booking;
    expect(held.status).toBe('Pending Payment');
    expect(held.hold_expires_at).toBeTruthy();
    expect(r.body.advance_due).toBeCloseTo(240); // 30% of 800
  });
  test('pay at salon is refused where an advance is required', async () => {
    const r = await A('post', '/api/bookings', { token: custA2, body: { service_ids: [svcA.Haircut], date: D(3), time: '12:00', payment_option: 'pay_at_salon' } });
    expect(r.status).toBe(400);
  });
  test('failed card leaves the hold in place', async () => {
    const r = await A('post', `/api/bookings/${held.id}/pay-advance`, { token: custA, body: { token: 'tok_fail' } });
    expect(r.status).toBe(402);
    const b = await A('get', `/api/bookings/${held.id}`, { token: custA });
    expect(b.body.booking.status).toBe('Pending Payment');
  });
  test('successful advance confirms and shows the balance', async () => {
    const r = await A('post', `/api/bookings/${held.id}/pay-advance`, { token: custA, body: { token: 'tok_ok' } });
    expect(r.status).toBe(200);
    expect(r.body.booking.status).toBe('Confirmed');
    expect(r.body.booking.advance_paid).toBeCloseTo(240);
    expect(r.body.booking.balance).toBeCloseTo(560);
  });
  test('another customer cannot see or pay the booking', async () => {
    expect((await A('get', `/api/bookings/${held.id}`, { token: custA2 })).status).toBe(404);
  });
  test('the confirmed slot no longer appears for that barber', async () => {
    const r = await A('get', `/api/availability?date=${D(3)}&service_ids=${svcA.Haircut}&barber_id=${held.barber.id}`, { token: custA });
    expect(r.body.slots.map((s) => s.time)).not.toContain('11:00');
  });
  test('unpaid hold that expired is released', async () => {
    const r = await A('post', '/api/bookings', { token: custA2, body: { service_ids: [svcA.Beard_trim || svcA['Beard trim']], date: D(4), time: '11:00', barber_id: barbers.Ali } });
    expect(r.status).toBe(201);
    await pool.query("UPDATE bookings SET hold_expires_at = now() - interval '1 minute' WHERE booking_id=$1", [r.body.booking.id]);
    const pay = await A('post', `/api/bookings/${r.body.booking.id}/pay-advance`, { token: custA2, body: {} });
    expect(pay.status).toBe(409);
    expect(pay.body.code).toBe('HOLD_EXPIRED');
    const again = await A('post', '/api/bookings', { token: custA, body: { service_ids: [svcA['Beard trim']], date: D(4), time: '11:00', barber_id: barbers.Ali } });
    expect(again.status).toBe(201);
  });
});

describe('manual barber conflict (FR-BKG-05)', () => {
  test('explains the clash, shows the booked range, other barbers and alternatives', async () => {
    const first = await A('post', '/api/bookings/walk-in', { token: sana, body: { customer: { name: 'Zeeshan', phone: '03001110001' }, service_ids: [svcA.Haircut], barber_id: barbers.Ali, date: D(9), time: '15:00' }, });
    expect(first.status).toBe(201);
    const r = await A('post', '/api/bookings', { token: custA, body: { service_ids: [svcA.Haircut], barber_id: barbers.Ali, date: D(9), time: '15:15' } });
    expect(r.status).toBe(409);
    expect(r.body.booked_ranges.length).toBeGreaterThan(0);
    expect(r.body.other_barbers.map((b) => b.name)).toEqual(expect.arrayContaining(['Bilal']));
    expect(r.body.alternative_times.length).toBeGreaterThan(0);
    expect(r.body.error || r.body.message).toMatch(/booked|busy|taken/i);
  });
  test('auto assignment picks a free barber when one is busy', async () => {
    const r = await A('post', '/api/bookings', { token: custA2, body: { service_ids: [svcA.Haircut], barber_id: 'auto', date: D(9), time: '15:00' } });
    expect(r.status).toBe(201);
    expect(r.body.booking.barber.id).not.toBe(barbers.Ali);
  });
  test('barber without the skill is refused', async () => {
    const r = await A('post', '/api/bookings', { token: custA, body: { service_ids: [svcA['Hair colour']], barber_id: barbers.Bilal, date: D(10), time: '11:00' } });
    expect(r.status).toBe(409);
    expect(r.body.code).toBe('NO_SKILL');
  });
});

describe('walk-in, billing and lifecycle (FR-WLK, FR-BRB)', () => {
  let w;
  test('reception creates a walk-in without a password and takes cash', async () => {
    const today = D(15);
    const r = await A('post', '/api/bookings/walk-in', { token: sana, body: { customer: { name: 'Walk Test', phone: '03009990000' }, service_ids: [svcA.Haircut, svcA['Beard trim']], date: today, time: '11:00', payment: { method: 'cash', amount: 500 } } });
    expect(r.status).toBe(201);
    w = r.body.booking;
    expect(w.source).toBe('walk_in');
    expect(w.total_amount).toBe(1200);
    expect(w.balance).toBe(700);
  });
  test('same phone number links to the same customer', async () => {
    const r = await A('post', '/api/bookings/walk-in', { token: sana, body: { customer: { name: 'Walk Test', phone: '03009990000' }, service_ids: [svcA.Facial], date: D(15), time: '17:00' } });
    expect(r.body.booking.customer.id).toBe(w.customer.id);
  });
  test('bill lists lines, payments and balance', async () => {
    const r = await A('get', `/api/bookings/${w.id}/bill`, { token: sana });
    expect(r.body.lines).toHaveLength(2);
    expect(r.body.total).toBe(1200);
    expect(r.body.balance).toBe(700);
    expect(r.body.invoice_no).toMatch(/^INV-/);
  });
  test('overpaying is rejected', async () => {
    expect((await A('post', `/api/bookings/${w.id}/payments`, { token: sana, body: { amount: 9999, method: 'cash' } })).status).toBe(400);
  });
  test('barber sees only own bookings and never a price', async () => {
    const owner = w.barber.id === barbers.Ali ? ali : w.barber.id === barbers.Bilal ? bilal : null;
    if (!owner) return;
    const r = await A('get', `/api/bookings?date=${D(15)}`, { token: owner });
    expect(r.status).toBe(200);
    const txt = JSON.stringify(r.body);
    expect(txt).not.toMatch(/price|total_amount|paid|balance|advance/);
    expect(r.body.bookings.every((b) => b.barber.id === w.barber.id)).toBe(true);
  });
  test('status flow: check-in, start, complete, in order only', async () => {
    const barberTok = w.barber.id === barbers.Ali ? ali : w.barber.id === barbers.Bilal ? bilal : ownerA;
    expect((await A('post', `/api/bookings/${w.id}/start`, { token: barberTok })).status).toBe(409); // not checked in yet
    expect((await A('post', `/api/bookings/${w.id}/check-in`, { token: sana })).body.booking.status).toBe('Waiting');
    expect((await A('post', `/api/bookings/${w.id}/start`, { token: barberTok })).body.booking.status).toBe('In Progress');
    expect((await A('post', `/api/bookings/${w.id}/complete`, { token: barberTok })).body.booking.status).toBe('Completed');
    const n = await A('get', '/api/notifications', { token: sana });
    expect(n.body.notifications.some((x) => x.type === 'service_completed')).toBe(true);
    const pay = await A('post', `/api/bookings/${w.id}/payments`, { token: sana, body: { amount: 700, method: 'card' } });
    expect(pay.body.booking.balance).toBe(0);
  });
  test('customers cannot use staff actions', async () => {
    expect((await A('post', `/api/bookings/${w.id}/check-in`, { token: custA })).status).toBe(403);
    expect((await A('post', '/api/bookings/walk-in', { token: custA, body: {} })).status).toBe(403);
  });
});

describe('cancellation policy and no-show (FR-CAN)', () => {
  let tid;
  const insertNear = async (minutesFromNow, customerEmail, paid) => {
    tid = tid || (await pool.query("SELECT tenant_id FROM resolve_tenant('salon-a')")).rows[0].tenant_id;
    const c = (await pool.query('SELECT user_id FROM users WHERE tenant_id=$1 AND email=$2', [tid, customerEmail])).rows[0].user_id;
    const bid = barbers.Hamza;
    const b = (await pool.query(`INSERT INTO bookings(tenant_id,branch_id,customer_id,barber_id,start_time,end_time,status,source,assign_mode,total_amount,policy_snapshot)
      VALUES ($1,(SELECT branch_id FROM users WHERE user_id=$3),$2,$3, now() + ($4||' minutes')::interval, now() + ($4||' minutes')::interval + interval '30 minutes','Confirmed','online','manual',800,'{"advance_percent":30,"cancel_window_hrs":2,"no_show_policy":"advance_kept"}') RETURNING booking_id`, [tid, c, bid, String(minutesFromNow)])).rows[0].booking_id;
    await pool.query("INSERT INTO booking_items(tenant_id,booking_id,service_id,price) SELECT $1,$2,service_id,price FROM services WHERE tenant_id=$1 AND name='Haircut'", [tid, b]).catch(() => {});
    if (paid) await pool.query("INSERT INTO payments(tenant_id,booking_id,amount,method,type,status) VALUES ($1,$2,$3,'online','advance','Paid')", [tid, b, paid]).catch(() => {});
    return b;
  };
  test('cancel outside the window refunds the advance', async () => {
    const early = await A('post', '/api/bookings', { token: custA, body: { service_ids: [svcA.Haircut], date: D(20), time: '11:00' } });
    await A('post', `/api/bookings/${early.body.booking.id}/pay-advance`, { token: custA, body: {} });
    const r = await A('post', `/api/bookings/${early.body.booking.id}/cancel`, { token: custA });
    expect(r.status).toBe(200);
    expect(r.body.booking.status).toBe('Cancelled');
    expect(r.body.refund).toBeCloseTo(240);
  });
  test('cancelled slot becomes free again', async () => {
    const r = await A('get', `/api/availability?date=${D(20)}&service_ids=${svcA.Haircut}`, { token: custA });
    expect(r.body.slots.map((s) => s.time)).toContain('11:00');
  });
  test('cancelling a second time is refused', async () => {
    const early = await A('post', '/api/bookings', { token: custA2, body: { service_ids: [svcA.Haircut], date: D(21), time: '11:00' } });
    await A('post', `/api/bookings/${early.body.booking.id}/cancel`, { token: custA2 });
    expect((await A('post', `/api/bookings/${early.body.booking.id}/cancel`, { token: custA2 })).status).toBe(409);
  });
  test('late cancellation inside the window keeps the advance', async () => {
    const b = await insertNear(60, 'salon-a.customer.a@example.test', 240);
    const r = await A('post', `/api/bookings/${b}/cancel`, { token: custA });
    expect(r.status).toBe(200);
    expect(r.body.refund || 0).toBe(0);
  });
  test('no-show cannot be marked before the appointment starts', async () => {
    const b = await insertNear(120, 'salon-a.customer.a@example.test');
    expect((await A('post', `/api/bookings/${b}/no-show`, { token: sana })).status).toBe(409);
  });
});

describe('barber pop-up feed and isolation', () => {
  test('alerts appear only within 5 minutes and carry no prices', async () => {
    const tid = (await pool.query("SELECT tenant_id FROM resolve_tenant('salon-a')")).rows[0].tenant_id;
    const c = (await pool.query('SELECT user_id FROM users WHERE tenant_id=$1 AND email=$2', [tid, 'salon-a.customer.b@example.test'])).rows[0].user_id;
    await pool.query(`INSERT INTO bookings(tenant_id,branch_id,customer_id,barber_id,start_time,end_time,status,source,assign_mode,total_amount)
      VALUES ($1,(SELECT branch_id FROM users WHERE user_id=$3),$2,$3, now() + interval '3 minutes', now() + interval '33 minutes','Confirmed','online','manual',800)`, [tid, c, barbers.Bilal]);
    const r = await A('get', '/api/bookings/alerts/upcoming', { token: bilal });
    expect(r.status).toBe(200);
    expect(r.body.alerts.length).toBeGreaterThan(0);
    expect(JSON.stringify(r.body)).not.toMatch(/price|total_amount|balance/);
    expect((await A('get', '/api/bookings/alerts/upcoming', { token: custA })).status).toBe(403);
  });
  test('salon B customer cannot book or read salon A bookings', async () => {
    const mine = await A('get', '/api/bookings', { token: custA });
    const id = mine.body.bookings[0].id;
    const r = await api('get', `/api/bookings/${id}`, { token: custB, tenant: 'salon-b' });
    expect(r.status).toBe(404);
    const cross = await api('post', '/api/bookings', { token: custB, tenant: 'salon-a', body: { service_ids: [svcA.Haircut], date: D(22), time: '11:00' } });
    expect(cross.status).toBe(403);
  });
});
