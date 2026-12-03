const { api, login, adminToken, PW } = require('./helpers');

const SLUG = 'two-branch-test';
const D = (n) => `2033-03-${String(n).padStart(2, '0')}`; // Tue 1 Mar 2033 onwards
let admin, owner, tenantId, mainId, cityId, barberMain, barberCity, receptionCity, customer, svc;
const T = (method, url, o = {}) => api(method, url, { tenant: SLUG, ...o });

beforeAll(async () => {
  admin = await adminToken();
  const plans = (await api('get', '/api/admin/plans', { token: admin })).body.plans;
  const premium = plans.find((p) => p.name === 'Premium').plan_id;
  const r = await api('post', '/api/admin/salons', { token: admin, body: { salon_name: 'Two Branch Test', slug: SLUG, plan_id: premium, owner: { name: 'TB Owner', email: `owner@${SLUG}.test`, phone: '0355-1111111', password: PW } } });
  expect(r.status).toBe(201);
  tenantId = r.body.salon.tenant_id;
  owner = await login(SLUG, `owner@${SLUG}.test`);
});

describe('Super Owner: add, list, stats, remove salons', () => {
  test('a salon added by the Super Owner is active with a first branch, hours and starter services', async () => {
    const b = await T('get', '/api/branches', { token: owner });
    expect(b.body.branches).toHaveLength(1);
    expect(b.body.branches[0].name).toBe('Main Branch');
    mainId = b.body.branches[0].id;
    const s = await T('get', '/api/settings', { token: owner });
    expect(s.body.hours).toHaveLength(7);
    svc = Object.fromEntries((await T('get', '/api/services', { token: owner })).body.services.map((x) => [x.name, x.id]));
    expect(svc.Haircut).toBeDefined();
  });
  test('duplicate address is refused and a reserved one too', async () => {
    const body = { salon_name: 'Dup', slug: SLUG, owner: { name: 'Dup Owner', email: 'dup@x.test', phone: '0355-2222222', password: PW } };
    expect((await api('post', '/api/admin/salons', { token: admin, body })).status).toBe(409);
    expect((await api('post', '/api/admin/salons', { token: admin, body: { ...body, slug: 'admin' } })).status).toBe(400);
  });
  test('only the Super Owner can use the platform console', async () => {
    expect((await api('post', '/api/admin/salons', { token: owner, tenant: SLUG, body: {} })).status).toBe(403);
    expect((await api('get', '/api/admin/stats', { token: owner, tenant: SLUG })).status).toBe(403);
  });
  test('stats show totals, booking status counts and one row per salon', async () => {
    const r = await api('get', '/api/admin/stats', { token: admin });
    expect(r.status).toBe(200);
    expect(r.body.totals.active_salons).toBeGreaterThanOrEqual(3);
    expect(r.body.totals.branches).toBeGreaterThanOrEqual(3);
    expect(r.body.salons.map((x) => x.slug)).toContain(SLUG);
    expect(Array.isArray(r.body.bookings_by_status)).toBe(true);
  });
  test('the list shows owner, branch and staff counts', async () => {
    const row = (await api('get', '/api/admin/salons', { token: admin })).body.salons.find((s) => s.slug === SLUG);
    expect(row.owner_email).toBe(`owner@${SLUG}.test`);
    expect(row.branches).toBe(1);
  });
});

describe('branches inside one salon', () => {
  test('owner adds a second branch with its own opening hours', async () => {
    const r = await T('post', '/api/branches', { token: owner, body: { name: 'City Branch', address: 'City centre' } });
    expect(r.status).toBe(201);
    cityId = r.body.branch.id;
    expect((await T('post', '/api/branches', { token: owner, body: { name: 'city branch' } })).status).toBe(409);
    const hours = (await T('get', `/api/settings?branch_id=${cityId}`, { token: owner })).body.hours.map((h) => ({ weekday: h.weekday, is_closed: false, open_time: '12:00', close_time: '18:00' }));
    const put = await T('put', '/api/settings', { token: owner, body: { branch_id: cityId, hours } });
    expect(put.status).toBe(200);
    expect(put.body.hours[2].open_time).toBe('12:00');
    // the main branch hours are untouched
    expect((await T('get', `/api/settings?branch_id=${mainId}`, { token: owner })).body.hours[2].open_time).toBe('10:00');
  });
  test('staff need a branch once there are two', async () => {
    const base = { role: 'Barber', name: 'Main Barber', email: 'mb@two.test', phone: '0355-3000001', password: PW, service_ids: [], schedule: [] };
    const r = await T('post', '/api/staff', { token: owner, body: base });
    expect(r.status).toBe(400);
    expect(r.body.code).toBe('BRANCH_REQUIRED');
    const week = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, start_time: '10:00', end_time: '20:00' }));
    const all = Object.values(svc);
    const a = await T('post', '/api/staff', { token: owner, body: { ...base, branch_id: mainId, service_ids: all, schedule: week } });
    expect(a.status).toBe(201);
    barberMain = a.body.staff.id;
    const b = await T('post', '/api/staff', { token: owner, body: { ...base, name: 'City Barber', email: 'cb@two.test', phone: '0355-3000002', branch_id: cityId, service_ids: all, schedule: week } });
    expect(b.status).toBe(201);
    barberCity = b.body.staff.id;
    const rc = await T('post', '/api/staff', { token: owner, body: { role: 'Receptionist', name: 'City Desk', email: 'cd@two.test', phone: '0355-3000003', password: PW, branch_id: cityId } });
    expect(rc.status).toBe(201);
    receptionCity = await login(SLUG, 'cd@two.test');
  });
  test('availability needs a branch and uses that branch\'s hours', async () => {
    customer = (await T('post', '/api/auth/register', { body: { name: 'TB Customer', email: 'c@two.test', phone: '0355-4000001', password: PW } })).body.token;
    const q = (extra) => T('get', `/api/availability?date=${D(2)}&service_ids=${svc.Haircut}${extra}`, { token: customer });
    expect((await q('')).status).toBe(400);
    const main = (await q(`&branch_id=${mainId}`)).body.slots.map((s) => s.time);
    const city = (await q(`&branch_id=${cityId}`)).body.slots.map((s) => s.time);
    expect(main[0]).toBe('10:00');
    expect(city[0]).toBe('12:00');
    expect(city[city.length - 1]).toBe('17:30');
  });
  test('a barber of the other branch cannot be picked', async () => {
    const r = await T('post', '/api/bookings', { token: customer, body: { service_ids: [svc.Haircut], branch_id: mainId, barber_id: barberCity, date: D(2), time: '13:00', payment_option: 'pay_at_salon' } });
    expect(r.status).toBe(400);
    expect(r.body.code).toBe('OTHER_BRANCH');
  });
  test('booking records the branch; the branch receptionist sees only her branch', async () => {
    const a = await T('post', '/api/bookings', { token: customer, body: { service_ids: [svc.Haircut], branch_id: cityId, date: D(2), time: '13:00' } });
    expect(a.status).toBe(201);
    expect(a.body.booking.branch.name).toBe('City Branch');
    const m = await T('post', '/api/bookings', { token: customer, body: { service_ids: [svc.Haircut], branch_id: mainId, date: D(2), time: '11:00' } });
    expect(m.status).toBe(201);
    const city = await T('get', `/api/bookings?date=${D(2)}`, { token: receptionCity });
    expect(city.body.bookings.map((x) => x.branch.name)).toEqual(['City Branch']);
    const all = await T('get', `/api/bookings?date=${D(2)}`, { token: owner });
    expect(all.body.bookings.length).toBe(2);
    const filtered = await T('get', `/api/bookings?date=${D(2)}&branch_id=${mainId}`, { token: owner });
    expect(filtered.body.bookings.map((x) => x.branch.name)).toEqual(['Main Branch']);
  });
  test('a branch with active staff cannot be closed, an empty one can, the last one never', async () => {
    expect((await T('post', `/api/branches/${cityId}/deactivate`, { token: owner })).status).toBe(409);
    const extra = (await T('post', '/api/branches', { token: owner, body: { name: 'Temp Branch' } })).body.branch.id;
    expect((await T('post', `/api/branches/${extra}/deactivate`, { token: owner })).status).toBe(204);
    expect((await T('get', '/api/branches', { token: owner })).body.branches.find((b) => b.id === extra).is_active).toBe(false);
    expect((await T('post', `/api/branches/${extra}/reactivate`, { token: owner })).status).toBe(204);
  });
  test('customers can read branches but not change them', async () => {
    expect((await T('get', '/api/branches', { token: customer })).status).toBe(200);
    expect((await T('post', '/api/branches', { token: customer, body: { name: 'Nope' } })).status).toBe(403);
  });
  test('the owner can put a staff member out (deactivate) and back', async () => {
    expect((await T('post', `/api/staff/${barberCity}/deactivate`, { token: owner })).status).toBe(204);
    const r = await T('get', `/api/availability?date=${D(3)}&service_ids=${svc.Haircut}&branch_id=${cityId}`, { token: customer });
    expect(r.body.slots).toEqual([]);
    expect((await T('patch', `/api/staff/${barberCity}`, { token: owner, body: { status: 'Active' } })).status).toBe(200);
  });
});

describe('removing a salon', () => {
  test('after removal nobody can log in, the public page is gone and it leaves the list', async () => {
    expect((await api('delete', `/api/admin/salons/${tenantId}`, { token: admin })).status).toBe(200);
    expect((await api('post', '/api/auth/login', { tenant: SLUG, body: { identifier: `owner@${SLUG}.test`, password: PW } })).status).toBe(404);
    expect((await api('get', '/api/public/salon', { tenant: SLUG })).status).toBe(404);
    expect((await api('get', '/api/admin/salons', { token: admin })).body.salons.map((s) => s.slug)).not.toContain(SLUG);
    expect((await api('delete', `/api/admin/salons/${tenantId}`, { token: admin })).status).toBe(404);
  });
});
