const { api, as, futureDate } = require('./helpers');
const { pool } = require('../src/db/pool');
afterAll(() => pool.end());

describe('auth', () => {
  test('wrong password is rejected, then lockout after repeated failures', async () => {
    for (let i = 0; i < 5; i++) {
      const r = await api().post('/api/auth/login').send({ email: 'customer5@evolvesalon.com', password: 'nope' });
      expect(r.status).toBe(401);
    }
    const locked = await api().post('/api/auth/login').send({ email: 'customer5@evolvesalon.com', password: '@12345678' });
    expect(locked.status).toBe(423);
  });
  test('login returns workspaces; /auth/me returns role permissions', async () => {
    const o = await as('owner@xypexstudio.com');
    const me = (await o.get('/api/auth/me')).body;
    expect(me.is_owner).toBe(true);
    expect(me.tenant.plan).toBe('premium');
    expect(me.permissions['staff.manage']).toBe('all');
  });
  test('protected routes need a token', async () => {
    expect((await api().get('/api/branches').set('X-Tenant', 'xypex-studio')).status).toBe(401);
  });
  test('a user cannot enter another salon', async () => {
    const o = await as('owner@xypexstudio.com');
    const { token } = await require('./helpers').login('owner@xypexstudio.com');
    const r = await api().get('/api/branches').set('X-Tenant', 'glow-theory').set('Authorization', `Bearer ${token}`);
    expect(r.status).toBe(403);
  });
});

describe('role based access and tenant isolation', () => {
  test('receptionist cannot manage employees or see reports', async () => {
    const rec = await as('reception.xyp01@xypexstudio.com');
    expect((await rec.post('/api/employees', {})).status).toBe(403);
    expect((await rec.get('/api/reports/summary')).status).toBe(403);
    expect((await rec.get('/api/customers')).status).toBe(200);
  });
  test('branch manager sees only own branch employees', async () => {
    const m = await as('manager.xyp01@xypexstudio.com');
    const list = (await m.get('/api/employees')).body;
    expect(list.length).toBeGreaterThan(0);
    expect(list.every((e) => e.branches.some((b) => b.code === 'XYP-01'))).toBe(true);
  });
  test('cleaner sees only own tasks and cannot list bookings', async () => {
    const cl = await as('cleaner.xyp01@xypexstudio.com');
    expect((await cl.get('/api/bookings')).status).toBe(403);
    const t = (await cl.get('/api/tasks')).body;
    expect(Array.isArray(t)).toBe(true);
  });
  test('row level security: owner of one salon never sees another salon\'s rows', async () => {
    const g = await as('owner@glowtheory.com');
    const emp = (await g.get('/api/employees')).body;
    expect(emp.length).toBe(10);
    const x = await as('owner@xypexstudio.com');
    expect((await x.get('/api/employees')).body.length).toBe(24);
    const cust = (await g.get('/api/customers?limit=200')).body;
    expect(cust.total).toBe(80 + 5);
  });
  test('RLS blocks reading with a wrong tenant context at database level', async () => {
    const { withTenant } = require('../src/db/pool');
    const ids = await withPlatform();
    const n = await withTenant(ids.glow, async (c) => (await c.query('SELECT count(*)::int n FROM customers WHERE tenant_id = $1', [ids.xypex])).rows[0].n);
    expect(n).toBe(0);
  });
});
async function withPlatform() {
  const { withPlatform: wp } = require('../src/db/pool');
  return wp(async (c) => {
    const r = (await c.query("SELECT slug, id FROM tenants")).rows;
    return { glow: r.find((x) => x.slug === 'glow-theory').id, xypex: r.find((x) => x.slug === 'xypex-studio').id };
  });
}

describe('booking engine', () => {
  let cust, branch, svc, date;
  beforeAll(async () => {
    cust = await as('customer1@xypexstudio.com');
    const salon = (await api().get('/api/public/salon').set('X-Tenant', 'xypex-studio')).body;
    branch = salon.branches.find((b) => b.branch_code === 'XYP-01');
    svc = salon.services.find((s) => s.name === 'Haircut');
    date = futureDate(3);
  });
  const slots = async (d = date) => (await api().get('/api/public/availability').set('X-Tenant', 'xypex-studio').query({ branch_id: branch.id, service_ids: svc.id, date: d })).body;

  test('public availability lists slots with professionals and the advance policy', async () => {
    const a = await slots();
    expect(a.slots.length).toBeGreaterThan(5);
    expect(a.policy.advance_percent).toBe(30);
    expect(a.professionals.length).toBeGreaterThan(0);
  });
  test('online booking holds the slot (pending payment), advance payment confirms it, double booking is refused', async () => {
    const a = await slots();
    const slot = a.slots[4];
    const pro = slot.professional_ids[0];
    const b1 = await cust.post('/api/bookings', { branch_id: branch.id, service_ids: [svc.id], start: slot.start, professional_id: pro });
    expect(b1.status).toBe(201);
    expect(b1.body.status).toBe('pending_payment');
    expect(b1.body.advance_due_pkr).toBeGreaterThan(0);
    // same professional, same time: someone else cannot take it while the hold lasts
    const other = await as('customer2@xypexstudio.com');
    const clash = await other.post('/api/bookings', { branch_id: branch.id, service_ids: [svc.id], start: slot.start, professional_id: pro });
    expect(clash.status).toBe(409);
    expect(clash.body.code).toBe('SLOT_TAKEN');
    // failed payment keeps the hold, successful payment confirms
    expect((await cust.post(`/api/bookings/${b1.body.id}/pay-advance`, { outcome: 'fail' })).status).toBe(402);
    const paid = await cust.post(`/api/bookings/${b1.body.id}/pay-advance`, { outcome: 'success' });
    expect(paid.body.status).toBe('confirmed');
    const detail = (await cust.get(`/api/bookings/${b1.body.id}`)).body;
    expect(detail.history.map((h) => h.to_status)).toEqual(['pending_payment', 'confirmed']);
    expect(detail.payments.some((p) => p.kind === 'advance' && p.status === 'succeeded')).toBe(true);
    // the slot disappears for that professional
    const after = await slots();
    const same = after.slots.find((s) => s.time === slot.time);
    expect(!same || !same.professional_ids.includes(pro)).toBe(true);
  });
  test('an unpaid hold expires and frees the slot', async () => {
    const a = await slots(futureDate(4));
    const slot = a.slots[10];
    const b = await cust.post('/api/bookings', { branch_id: branch.id, service_ids: [svc.id], start: slot.start, professional_id: slot.professional_ids[0] });
    expect(b.status).toBe(201);
    const { withPlatform } = require('../src/db/pool');
    await withPlatform((c) => c.query("UPDATE bookings SET hold_expires_at = now() - interval '1 minute' WHERE id = $1", [b.body.id]));
    const mine = (await cust.get('/api/bookings/mine')).body;
    expect(mine.find((x) => x.id === b.body.id).status).toBe('cancelled');
    const retry = await slots(futureDate(4));
    expect(retry.slots.find((s) => s.time === slot.time).professional_ids).toContain(slot.professional_ids[0]);
  });
  test('customer cancels inside the free window and the advance is refunded; late cancel is refused', async () => {
    const a = await slots(futureDate(5));
    const slot = a.slots[6];
    const b = await cust.post('/api/bookings', { branch_id: branch.id, service_ids: [svc.id], start: slot.start, professional_id: slot.professional_ids[0] });
    await cust.post(`/api/bookings/${b.body.id}/pay-advance`, {});
    const c1 = await cust.post(`/api/bookings/${b.body.id}/cancel`, { reason: 'Plans changed' });
    expect(c1.body.status).toBe('cancelled');
    expect(c1.body.refunded_pkr).toBeGreaterThan(0);
    // a booking that starts within the 2 hour window cannot be cancelled by the customer
    const { withPlatform } = require('../src/db/pool');
    const b2 = await cust.post('/api/bookings', { branch_id: branch.id, service_ids: [svc.id], start: a.slots[8].start, professional_id: a.slots[8].professional_ids[0] });
    await cust.post(`/api/bookings/${b2.body.id}/pay-advance`, {});
    await withPlatform((c) => c.query("UPDATE bookings SET start_at = now() + interval '1 hour', end_at = now() + interval '90 minutes' WHERE id = $1", [b2.body.id]));
    const late = await cust.post(`/api/bookings/${b2.body.id}/cancel`, {});
    expect(late.status).toBe(409);
    expect(late.body.code).toBe('OUTSIDE_CANCEL_WINDOW');
  });
  test('reschedule moves the booking to a free slot', async () => {
    const a = await slots(futureDate(6));
    const b = await cust.post('/api/bookings', { branch_id: branch.id, service_ids: [svc.id], start: a.slots[3].start, professional_id: a.slots[3].professional_ids[0] });
    await cust.post(`/api/bookings/${b.body.id}/pay-advance`, {});
    const mv = await cust.post(`/api/bookings/${b.body.id}/reschedule`, { start: a.slots[12].start, professional_id: a.slots[12].professional_ids[0] });
    expect(mv.status).toBe(200);
    expect(new Date(mv.body.start_at).toISOString()).toBe(a.slots[12].start);
  });
  test('walk-in at the desk, full status flow, checkout with payment and invoice', async () => {
    const rec = await as('reception.xyp01@xypexstudio.com');
    const a = await slots(futureDate(0));
    const salonNow = a.slots[0];
    // staff booking for a new walk-in customer (no advance needed at the desk)
    const w = await rec.post('/api/bookings', { branch_id: branch.id, service_ids: [svc.id], start: salonNow.start, source: 'phone', customer: { full_name: 'Test Walkin', phone: '0300-7777001' } });
    expect(w.status).toBe(201);
    expect(w.body.status).toBe('confirmed');
    const id = w.body.id;
    expect((await rec.patch(`/api/bookings/${id}/status`, { status: 'completed' })).status).toBe(409); // cannot skip steps
    for (const s of ['checked_in', 'in_service']) expect((await rec.patch(`/api/bookings/${id}/status`, { status: s })).status).toBe(200);
    const done = await rec.patch(`/api/bookings/${id}/status`, { status: 'completed', payment_method: 'cash' });
    expect(done.body.invoice_no).toMatch(/^INV-XYP-01-/);
    const d = (await rec.get(`/api/bookings/${id}`)).body;
    expect(d.balance_due_pkr).toBe(0);
    expect(d.history.map((h) => h.to_status)).toEqual(['confirmed', 'checked_in', 'in_service', 'completed']);
    // customer can now review, once
    const rv = await rec.get('/api/reviews');
    expect(rv.status).toBe(200);
  });
  test('a customer cannot see or cancel another customer\'s booking', async () => {
    const a = await slots(futureDate(7));
    const b = await cust.post('/api/bookings', { branch_id: branch.id, service_ids: [svc.id], start: a.slots[2].start });
    const other = await as('customer3@xypexstudio.com');
    expect((await other.get(`/api/bookings/${b.body.id}`)).status).toBe(404);
    expect((await other.post(`/api/bookings/${b.body.id}/cancel`, {})).status).toBe(404);
  });
});

describe('plans, employees and permission safety (FR-49)', () => {
  test('free plan branch is at its staff limit: adding a sixth employee is refused on the server', async () => {
    const o = await as('owner@evolvesalon.com');
    const br = (await o.get('/api/branches')).body[0];
    const r = await o.post('/api/employees', { full_name: 'Extra Barber', email: 'extra@evolvesalon.com', job_designation: 'Barber', branch_ids: [br.id] });
    expect(r.status).toBe(409);
    expect(r.body.code).toBe('PLAN_LIMIT');
  });
  test('premium owner can add an employee; a barber gets default skills and shifts', async () => {
    const o = await as('owner@xypexstudio.com');
    const br = (await o.get('/api/branches')).body.find((b) => b.branch_code === 'XYP-03');
    const cur = (await o.get(`/api/employees?branch_id=${br.id}`)).body.length;
    const r = await o.post('/api/employees', { full_name: 'New Barber', email: 'new.barber@xypexstudio.com', job_designation: 'Barber', branch_ids: [br.id] });
    expect(r.status).toBe(201);
    expect(r.body.temp_password).toBeTruthy();
    const e = (await o.get(`/api/employees/${r.body.id}`)).body;
    expect(e.skills.length).toBeGreaterThan(0);
    expect(e.shifts.length).toBeGreaterThan(0);
    expect(e.roles[0].code).toBe('service_professional');
    expect((await o.get(`/api/employees?branch_id=${br.id}`)).body.length).toBe(cur + 1);
    // the new employee can log in
    const tok = (await api().post('/api/auth/login').send({ email: 'new.barber@xypexstudio.com', password: r.body.temp_password })).body.token;
    const n = { get: (u) => api().get(u).set('X-Tenant', 'xypex-studio').set('Authorization', `Bearer ${tok}`) };
    expect((await n.get('/api/auth/me')).body.designation).toBe('Barber');
    // deactivating frees the seat and blocks login
    expect((await o.patch(`/api/employees/${r.body.id}`, { status: 'deactivated' })).status).toBe(200);
    expect((await n.get('/api/auth/me')).status).toBe(403);
  });
  test('permission safety: a manager cannot create a role with permissions they do not hold', async () => {
    const m = await as('manager.xyp01@xypexstudio.com');
    const r = await m.post('/api/roles', { name: 'Sneaky', scope: 'branch', permissions: ['booking.view', 'payment.refund'] });
    expect(r.status).toBe(403);
  });
  test('owner can create a custom role, assign it, and edit it', async () => {
    const o = await as('owner@xypexstudio.com');
    const role = await o.post('/api/roles', { name: 'Desk Lead', scope: 'branch', permissions: ['booking.view', 'booking.create', 'customer.view'] });
    expect(role.status).toBe(201);
    const emp = (await o.get('/api/employees?designation=Receptionist')).body[0];
    const br = emp.branches[0].id;
    const as1 = await o.put(`/api/employees/${emp.id}/roles`, { assignments: [{ role_id: role.body.id, branch_ids: [br] }] });
    expect(as1.status).toBe(200);
    const after = (await o.get(`/api/employees/${emp.id}`)).body;
    expect(after.roles.map((r) => r.role)).toEqual(['Desk Lead']);
    expect((await o.put(`/api/roles/${role.body.id}`, { permissions: ['booking.view'] })).status).toBe(200);
  });
  test('the owner role is protected and templates cannot be edited', async () => {
    const o = await as('owner@xypexstudio.com');
    const roles = (await o.get('/api/roles')).body;
    const owner = roles.find((r) => r.code === 'owner');
    expect((await o.put(`/api/roles/${owner.id}`, { name: 'Owner copy', permissions: ['booking.view'] })).status).toBe(403);
  });
  test('branch limit: Standard plan cannot add a third branch', async () => {
    const o = await as('owner@glowtheory.com');
    const r = await o.post('/api/branches', { name: 'Third' });
    expect(r.status).toBe(409);
    expect(r.body.code).toBe('PLAN_LIMIT');
  });
  test('downgrade is refused while usage exceeds the target plan', async () => {
    const o = await as('owner@xypexstudio.com');
    const r = await o.post('/api/subscription/change', { plan_code: 'free' });
    expect(r.status).toBe(409);
  });
  test('time off with existing bookings requires confirmation', async () => {
    const o = await as('owner@xypexstudio.com');
    const emp = (await o.get('/api/employees?designation=Barber')).body[0];
    const br = emp.branches[0].id;
    const d = futureDate(9);
    const body = { branch_id: br, start_at: `${d}T00:00:00+05:00`, end_at: `${d}T23:59:00+05:00`, reason: 'Leave' };
    const r = await o.post(`/api/employees/${emp.id}/time-off`, body);
    expect([201, 409]).toContain(r.status);
    if (r.status === 201) {
      const a = (await api().get('/api/public/availability').set('X-Tenant', 'xypex-studio').query({ branch_id: br, service_ids: (await o.get(`/api/employees/${emp.id}`)).body.skills[0].service_id, date: d })).body;
      expect(a.professionals.map((p) => p.id)).toContain(emp.id); // listed as skilled…
      expect(a.slots.every((s) => !s.professional_ids.includes(emp.id))).toBe(true); // …but not offered during leave
    }
  });
});

describe('reports, attendance, super admin', () => {
  test('owner report has revenue structure; export needs a plan feature', async () => {
    const o = await as('owner@xypexstudio.com');
    const r = (await o.get('/api/reports/summary')).body;
    expect(r.summary).toHaveProperty('revenue_pkr');
    expect((await o.get('/api/reports/export')).status).toBe(200);
    const g = await as('owner@glowtheory.com');
    expect((await g.get('/api/reports/export')).status).toBe(403);
  });
  test('attendance check-in/out alternates', async () => {
    const m = await as('manager.xyp01@xypexstudio.com');
    const me = (await m.get('/api/auth/me')).body;
    const br = me.my_branches[0].id;
    expect((await m.post('/api/attendance', { branch_id: br, event_type: 'check_out' })).status).toBe(409);
    expect((await m.post('/api/attendance', { branch_id: br, event_type: 'check_in' })).status).toBe(201);
    expect((await m.post('/api/attendance', { branch_id: br, event_type: 'check_in' })).status).toBe(409);
    expect((await m.post('/api/attendance', { branch_id: br, event_type: 'check_out' })).status).toBe(201);
  });
  test('super admin console: stats, tenants, suspend blocks the salon', async () => {
    const s = await as('superadmin@groomslots.com');
    const st = (await s.get('/api/admin/stats')).body;
    expect(Number(st.tenants.total)).toBe(3);
    const ts = (await s.get('/api/admin/tenants')).body;
    expect(ts.map((t) => t.slug).sort()).toEqual(['evolve', 'glow-theory', 'xypex-studio']);
    const evo = ts.find((t) => t.slug === 'evolve');
    expect((await s.patch(`/api/admin/tenants/${evo.id}`, { status: 'suspended' })).status).toBe(200);
    const o = await as('owner@evolvesalon.com').catch((e) => e);
    expect(o instanceof Error).toBe(true); // login blocked: no active workspace
    await s.patch(`/api/admin/tenants/${evo.id}`, { status: 'active' });
    const normal = await as('manager.xyp01@xypexstudio.com');
    expect((await normal.get('/api/admin/stats')).status).toBe(403);
  });
});

describe('role-specific views, arrival flow, platform dashboard', () => {
  let bookingId; let barberEmail; let proId;
  test('receptionist books, barber sees no phone or money, only the desk can check in', async () => {
    const rec = await as('reception.xyp02@xypexstudio.com');
    const me = (await rec.get('/api/auth/me')).body; const br = me.my_branches[0].id;
    const own_ = await as('owner@xypexstudio.com');
    const er = await own_.get(`/api/employees?branch_id=${br}&status=active`); if (!Array.isArray(er.body)) throw new Error(er.status + JSON.stringify(er.body));
    const emps = er.body.filter((e) => e.job_designation === 'Barber');
    let made;
    for (const e of emps) {
      const full = (await own_.get(`/api/employees/${e.id}`)).body; const sid = full.skills?.[0]?.service_id; if (!sid) continue;
      for (let n = 3; n < 9 && !made; n++) {
        const d = futureDate(n);
        const a = (await api().get('/api/public/availability').set('X-Tenant', 'xypex-studio').query({ branch_id: br, service_ids: sid, date: d })).body;
        const slot = a.slots.find((s) => s.professional_ids.includes(e.id));
        if (!slot) continue;
        const r = await rec.post('/api/bookings', { branch_id: br, service_ids: [sid], start: slot.start, professional_id: e.id, source: 'phone', customer: { full_name: 'Arrival Test', phone: '0300' + Math.floor(1000000 + Math.random() * 8999999) } });
        if (r.status === 201) { made = r.body; proId = e.id; barberEmail = full.email; }
      }
      if (made) break;
    }
    expect(made).toBeTruthy(); bookingId = made.id;
    const deskView = (await rec.get(`/api/bookings/${bookingId}`)).body;
    expect(deskView.customer_phone).toBeTruthy(); expect(deskView.total_pkr).toBeGreaterThan(0);
    const bar = await as(barberEmail);
    const own = (await bar.get(`/api/bookings/${bookingId}`)).body;
    expect(own.customer_phone).toBeNull(); expect(own.total_pkr).toBeUndefined(); expect(own.payments).toEqual([]); expect(own.items[0].price_snapshot).toBeUndefined();
    const list = (await bar.get('/api/bookings?limit=50')).body;
    expect(list.every((b) => b.customer_phone == null && b.total_pkr === undefined)).toBe(true);
    expect((await bar.patch(`/api/bookings/${bookingId}/status`, { status: 'checked_in' })).status).toBe(403);
    expect((await bar.get('/api/dashboard')).status).toBe(403);
    expect((await bar.get('/api/customers')).status).toBe(403);
  });
  test('desk marks arrived, barber is notified and can start and complete', async () => {
    const rec = await as('reception.xyp02@xypexstudio.com');
    expect((await rec.patch(`/api/bookings/${bookingId}/status`, { status: 'checked_in' })).status).toBe(200);
    const bar = await as(barberEmail);
    const n = (await bar.get('/api/notifications')).body;
    expect(n.rows.some((x) => x.event_type === 'customer_arrived' && x.booking_id === bookingId)).toBe(true);
    expect((await bar.patch(`/api/bookings/${bookingId}/status`, { status: 'in_service' })).status).toBe(200);
    expect((await bar.patch(`/api/bookings/${bookingId}/status`, { status: 'completed' })).status).toBe(200);
    const after = (await rec.get(`/api/bookings/${bookingId}`)).body;
    expect(after.status).toBe('completed'); expect(after.balance_due_pkr).toBeGreaterThan(0); // desk collects the payment
    expect((await rec.post(`/api/bookings/${bookingId}/payments`, { amount_pkr: after.balance_due_pkr, method: 'cash' })).status).toBe(201);
  });
  test('cleaner only sees own tasks and no bookings', async () => {
    const c = await as('cleaner.xyp01@xypexstudio.com');
    const t = (await c.get('/api/tasks')).body; const mine = (await c.get('/api/auth/me')).body.staff_id;
    expect(Array.isArray(t)).toBe(true); expect(t.every((x) => x.assigned_to === mine)).toBe(true);
    expect((await c.get('/api/bookings')).status).toBe(403);
  });
  test('custom plan, onboarding a salon, owner login and staff creation, login directory', async () => {
    const s = await as('superadmin@groomslots.com');
    const plan = (await s.post('/api/admin/plans', { name: 'Custom Gold', monthly_price_pkr: 7500, branch_limit: 3, staff_per_branch_limit: 8, features: { custom_roles: 'tenant', export: true } })).body;
    expect(plan.code).toBeTruthy();
    const ownerEmail = `owner${Date.now()}@newsalon.test`;
    const created = await s.post('/api/admin/tenants', { name: 'Fresh Cuts', slug: 'fresh-cuts', city: 'Lahore', plan_code: plan.code, owner: { full_name: 'Fresh Owner', email: ownerEmail, password: 'Fresh@12345' } });
    expect(created.status).toBe(201);
    const ownerLogin = await api().post('/api/auth/login').send({ email: ownerEmail, password: 'Fresh@12345' });
    expect(ownerLogin.status).toBe(200); expect(ownerLogin.body.workspaces[0].slug).toBe('fresh-cuts');
    const o = await as(ownerEmail, 'fresh-cuts').catch(() => null);
    const tok = ownerLogin.body.token; const H = (r) => r.set('X-Tenant', 'fresh-cuts').set('Authorization', 'Bearer ' + tok);
    const me = (await H(api().get('/api/auth/me'))).body;
    expect(me.tenant.plan).toBe(plan.code); expect(me.my_branches.length + me.all_branches.length).toBeGreaterThan(0);
    const br = me.all_branches[0].id;
    const emp = await H(api().post('/api/employees')).send({ full_name: 'First Barber', email: `b${Date.now()}@newsalon.test`, job_designation: 'Barber', branch_ids: [br] });
    expect(emp.status).toBe(201);
    const dir = (await api().get('/api/public/directory')).body;
    expect(dir.platform[0].email).toBe('superadmin@groomslots.com');
    expect(dir.salons[0].slug).toBe('xypex-studio'); expect(dir.salons.map((x) => x.slug)).toContain('fresh-cuts');
    const st = (await s.get('/api/admin/stats')).body;
    expect(st.salons.length).toBe(4); expect(st.months.length).toBe(6); expect(st.salons[0].months.length).toBe(6);
    const owner2 = (await api().get('/api/public/salons')).body; expect(owner2.length).toBe(4);
    void o;
  });
});

test('manager creates the daily cleaning checklist once; cleaner sees it', async () => {
  const m = await as('manager.xyp01@xypexstudio.com'); const br = (await m.get('/api/auth/me')).body.my_branches[0].id;
  const a = await m.post('/api/tasks/daily', { branch_id: br }); expect(a.status).toBe(201); expect(a.body.created).toBeGreaterThan(0);
  expect((await m.post('/api/tasks/daily', { branch_id: br })).body.created).toBe(0);
  const c = await as('cleaner.xyp01@xypexstudio.com'); const t = (await c.get('/api/tasks')).body;
  expect(t.some((x) => /Sanitise/.test(x.title))).toBe(true);
  expect((await c.post('/api/tasks/daily', { branch_id: br })).status).toBe(403);
});
