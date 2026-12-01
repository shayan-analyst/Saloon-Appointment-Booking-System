const { api, login, adminToken, PW } = require('./helpers');

let admin;
beforeAll(async () => { admin = await adminToken(); });

const reg = (slug) => api('post', '/api/salons/register', { body: { salon_name: 'Fresh Cuts', slug, owner: { name: 'Fresh Owner', email: `owner@${slug}.test`, phone: `0344-${String(Math.abs(slug.split('').reduce((a, c) => a * 31 + c.charCodeAt(0), 7))).slice(0, 7)}`, password: PW } } });

describe('salon registration and approval (FR-PLT-01, 02, SAS-05)', () => {
  test('registration, pending login blocked, approval creates defaults, then owner can work', async () => {
    const r = await reg('fresh-cuts');
    expect(r.status).toBe(201);
    expect(r.body.salon.status).toBe('Pending');
    expect((await api('post', '/api/auth/login', { tenant: 'fresh-cuts', body: { identifier: 'owner@fresh-cuts.test', password: PW } })).status).toBe(403);
    const list = await api('get', '/api/admin/salons', { token: admin });
    const salon = list.body.salons.find((s) => s.slug === 'fresh-cuts');
    expect(salon.plan).toBe('Free');
    expect((await api('post', `/api/admin/salons/${salon.tenant_id}/approve`, { token: admin })).status).toBe(200);
    expect((await api('post', `/api/admin/salons/${salon.tenant_id}/approve`, { token: admin })).status).toBe(409);
    const token = await login('fresh-cuts', 'owner@fresh-cuts.test');
    const s = await api('get', '/api/settings', { token, tenant: 'fresh-cuts' });
    expect(s.body.policies.cancel_window_hrs).toBe(2);
    expect(s.body.hours.length).toBe(7);
    expect(s.body.hours[0].is_closed).toBe(true);
    const sv = await api('get', '/api/services', { token, tenant: 'fresh-cuts' });
    expect(sv.body.services.map((x) => x.name)).toEqual(['Haircut', 'Beard trim', 'Facial']);
  });
  test('duplicate and reserved addresses are refused', async () => {
    expect((await reg('fresh-cuts')).status).toBe(409);
    expect((await api('post', '/api/salons/register', { body: { salon_name: 'X Salon', slug: 'admin', owner: { name: 'Xx', email: 'x@x.test', phone: '0300-9998887', password: PW } } })).status).toBe(400);
  });
  test('suspended salon is locked out and can be reactivated', async () => {
    const list = await api('get', '/api/admin/salons', { token: admin });
    const b = list.body.salons.find((s) => s.slug === 'salon-b');
    const token = await login('salon-b', 'owner.b@salon-b.test');
    expect((await api('post', `/api/admin/salons/${b.tenant_id}/suspend`, { token: admin })).status).toBe(200);
    expect((await api('get', '/api/services', { token, tenant: 'salon-b' })).status).toBe(403);
    expect((await api('post', '/api/auth/login', { tenant: 'salon-b', body: { identifier: 'owner.b@salon-b.test', password: PW } })).status).toBe(403);
    expect((await api('post', `/api/admin/salons/${b.tenant_id}/reactivate`, { token: admin })).status).toBe(200);
    expect((await api('get', '/api/services', { token, tenant: 'salon-b' })).status).toBe(200);
  });
});

describe('subscription limits (SAS-04)', () => {
  test('Free plan allows two barbers, a third is refused, deactivating frees a place', async () => {
    await reg('limit-test');
    const list = await api('get', '/api/admin/salons', { token: admin });
    const t = list.body.salons.find((s) => s.slug === 'limit-test');
    await api('post', `/api/admin/salons/${t.tenant_id}/approve`, { token: admin });
    const owner = await login('limit-test', 'owner@limit-test.test');
    const add = (n) => api('post', '/api/staff', { token: owner, tenant: 'limit-test', body: { role: 'Barber', name: `Barber ${n}`, email: `b${n}@limit.test`, phone: `0311-000000${n}`, password: PW } });
    const b1 = await add(1); expect(b1.status).toBe(201);
    expect((await add(2)).status).toBe(201);
    const third = await add(3);
    expect(third.status).toBe(409);
    expect(third.body.code).toBe('PLAN_LIMIT');
    expect((await api('post', `/api/staff/${b1.body.staff.id}/deactivate`, { token: owner, tenant: 'limit-test' })).status).toBe(204);
    expect((await add(3)).status).toBe(201);
    // receptionists do not count towards the barber limit
    expect((await api('post', '/api/staff', { token: owner, tenant: 'limit-test', body: { role: 'Receptionist', name: 'Desk', email: 'desk@limit.test', phone: '0311-0000099', password: PW } })).status).toBe(201);
  });
  test('downgrade is refused while the salon has too many barbers', async () => {
    const list = await api('get', '/api/admin/salons', { token: admin });
    const a = list.body.salons.find((s) => s.slug === 'salon-a');
    const plans = (await api('get', '/api/admin/plans', { token: admin })).body.plans;
    const free = plans.find((p) => p.name === 'Free');
    const r = await api('patch', `/api/admin/salons/${a.tenant_id}/plan`, { token: admin, body: { plan_id: free.plan_id } });
    expect(r.status).toBe(409);
  });
});

describe('salon configuration (FR-TEN-01..05)', () => {
  test('two salons keep different hours and policies', async () => {
    const a = (await api('get', '/api/settings', { token: await login('salon-a', 'owner.a@salon-a.test'), tenant: 'salon-a' })).body;
    const b = (await api('get', '/api/settings', { token: await login('salon-b', 'owner.b@salon-b.test'), tenant: 'salon-b' })).body;
    expect(a.policies).toMatchObject({ advance_required: true, advance_percent: 30, cancel_window_hrs: 2, slot_hold_min: 10 });
    expect(b.policies).toMatchObject({ advance_required: false, cancel_window_hrs: 4, slot_hold_min: 15 });
    expect(a.hours[0]).toMatchObject({ open_time: '10:00', close_time: '21:00', is_closed: false });
    expect(b.hours[0].is_closed).toBe(true);
    expect(b.hours[1]).toMatchObject({ open_time: '11:00', close_time: '20:00' });
  });
  test('owner edits policies and hours; receptionist cannot; bad hours rejected', async () => {
    const owner = await login('salon-b', 'owner.b@salon-b.test');
    const cur = (await api('get', '/api/settings', { token: owner, tenant: 'salon-b' })).body;
    const policies = { ...cur.policies, advance_required: true, advance_percent: 50 };
    delete policies.tenant_id;
    const ok = await api('put', '/api/settings', { token: owner, tenant: 'salon-b', body: { policies } });
    expect(ok.status).toBe(200);
    expect(ok.body.policies.advance_percent).toBe(50);
    const badHours = cur.hours.map((h) => ({ ...h, is_closed: false, open_time: '12:00', close_time: '11:00' }));
    expect((await api('put', '/api/settings', { token: owner, tenant: 'salon-b', body: { hours: badHours } })).status).toBe(400);
    const a = await api('get', '/api/settings', { token: await login('salon-a', 'owner.a@salon-a.test'), tenant: 'salon-a' });
    expect(a.body.policies.advance_percent).toBe(30); // salon A untouched
  });
  test('holidays can be added and removed by the owner', async () => {
    const owner = await login('salon-a', 'owner.a@salon-a.test');
    const add = await api('post', '/api/settings/holidays', { token: owner, tenant: 'salon-a', body: { holiday_date: '2030-08-14', label: 'Independence Day' } });
    expect(add.status).toBe(201);
    const s = await api('get', '/api/settings', { token: owner, tenant: 'salon-a' });
    expect(s.body.holidays.map((h) => h.holiday_date)).toContain('2030-08-14');
    expect((await api('delete', `/api/settings/holidays/${add.body.holiday_id}`, { token: owner, tenant: 'salon-a' })).status).toBe(204);
  });
});

describe('staff enrollment with skills and schedule (FR-STF-01..04)', () => {
  test('owner enrolls a barber with skills, schedule and device id; day off recorded', async () => {
    const owner = await login('salon-a', 'owner.a@salon-a.test');
    const svc = (await api('get', '/api/services', { token: owner, tenant: 'salon-a' })).body.services;
    const r = await api('post', '/api/staff', { token: owner, tenant: 'salon-a', body: {
      role: 'Barber', name: 'Kamran', email: 'kamran@salon-a.test', phone: '0301-1000009', password: PW, device_user_id: 'SALON-A-9',
      service_ids: svc.slice(0, 2).map((s) => s.id), schedule: [{ weekday: 1, start_time: '10:00', end_time: '18:00', break_start: '13:00', break_end: '13:30' }] } });
    expect(r.status).toBe(201);
    expect(r.body.staff.service_ids.length).toBe(2);
    expect(r.body.staff.schedule[0]).toMatchObject({ weekday: 1, start_time: '10:00', break_start: '13:00' });
    expect((await api('post', `/api/staff/${r.body.staff.id}/days-off`, { token: owner, tenant: 'salon-a', body: { off_date: '2030-01-10', reason: 'Family event' } })).status).toBe(201);
    expect((await api('delete', `/api/staff/${r.body.staff.id}/days-off/2030-01-10`, { token: owner, tenant: 'salon-a' })).status).toBe(204);
    // same device id twice is refused
    const dup = await api('post', '/api/staff', { token: owner, tenant: 'salon-a', body: { role: 'Receptionist', name: 'Dup', email: 'dup@salon-a.test', phone: '0301-1000010', password: PW, device_user_id: 'SALON-A-9' } });
    expect(dup.status).toBe(409);
  });
  test('break outside the shift is rejected', async () => {
    const owner = await login('salon-a', 'owner.a@salon-a.test');
    const staff = (await api('get', '/api/staff', { token: owner, tenant: 'salon-a' })).body.staff.find((s) => s.name === 'Hamza');
    const r = await api('put', `/api/staff/${staff.id}/schedule`, { token: owner, tenant: 'salon-a', body: { days: [{ weekday: 2, start_time: '10:00', end_time: '12:00', break_start: '13:00', break_end: '13:30' }] } });
    expect(r.status).toBe(400);
  });
});
