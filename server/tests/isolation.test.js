const { api, login, adminToken } = require('./helpers');
const { pool, withTenant } = require('../src/db/pool');

let ownerA, ownerB, ali, sana, customerA;
const tenantId = async (slug) => (await api('get', '/api/public/salon', { tenant: slug })).body && (await pool.query('SELECT tenant_id FROM resolve_tenant($1)', [slug])).rows[0].tenant_id;
beforeAll(async () => {
  ownerA = await login('salon-a', 'owner.a@salon-a.test');
  ownerB = await login('salon-b', 'owner.b@salon-b.test');
  ali = await login('salon-a', 'ali@salon-a.test');
  sana = await login('salon-a', 'sana@salon-a.test');
  customerA = await login('salon-a', 'salon-a.customer.a@example.test');
});

describe('tenant isolation (NFR-SEC-03, SAS-02)', () => {
  test('a token for salon A is rejected on salon B address', async () => {
    const r = await api('get', '/api/services', { token: ownerA, tenant: 'salon-b' });
    expect(r.status).toBe(403);
  });
  test('each owner sees only own services and prices', async () => {
    const a = await api('get', '/api/services', { token: ownerA, tenant: 'salon-a' });
    const b = await api('get', '/api/services', { token: ownerB, tenant: 'salon-b' });
    expect(a.body.services.find((s) => s.name === 'Haircut').price).toBe(800);
    expect(b.body.services.find((s) => s.name === 'Haircut').price).toBe(700);
    const ids = new Set(a.body.services.map((s) => s.id));
    expect(b.body.services.some((s) => ids.has(s.id))).toBe(false);
  });
  test('guessing another salon\'s service id does not work', async () => {
    const b = await api('get', '/api/services', { token: ownerB, tenant: 'salon-b' });
    const idB = b.body.services[0].id;
    const r = await api('patch', `/api/services/${idB}`, { token: ownerA, tenant: 'salon-a', body: { price: 1 } });
    expect(r.status).toBe(404);
    const still = await api('get', '/api/services', { token: ownerB, tenant: 'salon-b' });
    expect(still.body.services[0].price).toBeGreaterThan(1);
  });
  test('owner cannot give a barber a service from another salon', async () => {
    const b = await api('get', '/api/services', { token: ownerB, tenant: 'salon-b' });
    const staff = await api('get', '/api/staff', { token: ownerA, tenant: 'salon-a' });
    const barber = staff.body.staff.find((s) => s.name === 'Ali');
    const r = await api('put', `/api/staff/${barber.id}/services`, { token: ownerA, tenant: 'salon-a', body: { service_ids: [b.body.services[0].id] } });
    expect(r.status).toBe(400);
  });
  test('database row-level security hides other salons even with a bad query', async () => {
    const a = await tenantId('salon-a'); const b = await tenantId('salon-b');
    await withTenant(a, async (c) => {
      expect((await c.query('SELECT count(*)::int n FROM users WHERE tenant_id=$1', [b])).rows[0].n).toBe(0);
      expect((await c.query('SELECT count(*)::int n FROM services')).rows[0].n).toBe(5);
      expect((await c.query('SELECT count(*)::int n FROM tenants')).rows[0].n).toBe(1);
    });
  });
  test('row-level security blocks writing into another salon', async () => {
    const a = await tenantId('salon-a'); const b = await tenantId('salon-b');
    await expect(withTenant(a, (c) => c.query("INSERT INTO services(tenant_id,name,duration_min,price) VALUES ($1,'Sneaky',10,1)", [b]))).rejects.toThrow(/row-level security/);
  });
  test('a query with no tenant context returns nothing', async () => {
    const r = await pool.query('SELECT count(*)::int n FROM services');
    expect(r.rows[0].n).toBe(0);
  });
  test('composite foreign keys stop a booking pointing at another salon\'s barber', async () => {
    const { Client } = require('pg');
    const c = new Client({ connectionString: process.env.ADMIN_DATABASE_URL }); await c.connect();
    const a = (await c.query("SELECT tenant_id FROM tenants WHERE slug='salon-a'")).rows[0].tenant_id;
    const cust = (await c.query("SELECT user_id FROM users WHERE tenant_id=$1 AND role='Customer' LIMIT 1", [a])).rows[0].user_id;
    const barberB = (await c.query("SELECT u.user_id FROM users u JOIN tenants t USING (tenant_id) WHERE t.slug='salon-b' AND u.role='Barber'")).rows[0].user_id;
    await expect(c.query("INSERT INTO bookings(tenant_id,branch_id,customer_id,barber_id,source,start_time,end_time,status) VALUES ($1,(SELECT branch_id FROM users WHERE user_id=$3),$2,$3,'online',now(),now()+interval '30 min','Confirmed')", [a, cust, barberB])).rejects.toThrow(/foreign key/);
    await c.end();
  });
  test('double booking of one barber is refused by the database', async () => {
    const { Client } = require('pg');
    const c = new Client({ connectionString: process.env.ADMIN_DATABASE_URL }); await c.connect();
    const a = (await c.query("SELECT tenant_id FROM tenants WHERE slug='salon-a'")).rows[0].tenant_id;
    const cust = (await c.query("SELECT user_id FROM users WHERE tenant_id=$1 AND role='Customer' LIMIT 1", [a])).rows[0].user_id;
    const ali_ = (await c.query("SELECT user_id FROM users WHERE tenant_id=$1 AND name='Ali'", [a])).rows[0].user_id;
    const ins = (s, e, st = 'Confirmed') => c.query("INSERT INTO bookings(tenant_id,branch_id,customer_id,barber_id,source,start_time,end_time,status) VALUES ($1,(SELECT branch_id FROM users WHERE user_id=$3),$2,$3,'online',$4,$5,$6)", [a, cust, ali_, s, e, st]);
    await ins('2031-01-05 10:00+00', '2031-01-05 10:30+00');
    await expect(ins('2031-01-05 10:15+00', '2031-01-05 10:45+00')).rejects.toThrow(/bookings_no_overlap/);
    await ins('2031-01-05 10:30+00', '2031-01-05 11:00+00');           // back-to-back is fine
    await ins('2031-01-05 10:00+00', '2031-01-05 10:30+00', 'Cancelled'); // cancelled slots are free again
    await c.end();
  });
});

describe('role-based access (NFR-SEC-04, FR-SRV-03, FR-BRB-04)', () => {
  test('barber sees service names and durations but never prices', async () => {
    const r = await api('get', '/api/services', { token: ali, tenant: 'salon-a' });
    expect(r.status).toBe(200);
    expect(r.body.services.length).toBe(5);
    for (const s of r.body.services) { expect(s.price).toBeUndefined(); expect(s.duration_min).toBeGreaterThan(0); }
    expect(JSON.stringify(r.body)).not.toMatch(/price/);
  });
  test('barber cannot change services, settings or staff', async () => {
    expect((await api('post', '/api/services', { token: ali, tenant: 'salon-a', body: { name: 'Free cut', duration_min: 20, price: 0 } })).status).toBe(403);
    expect((await api('put', '/api/settings', { token: ali, tenant: 'salon-a', body: {} })).status).toBe(403);
    expect((await api('get', '/api/staff', { token: ali, tenant: 'salon-a' })).status).toBe(403);
  });
  test('receptionist cannot enroll staff (FR-STF-01)', async () => {
    const r = await api('post', '/api/staff', { token: sana, tenant: 'salon-a', body: { role: 'Barber', name: 'Test Barber', email: 'tb@x.test', phone: '0300-1112223', password: 'Password@123' } });
    expect(r.status).toBe(403);
  });
  test('customer cannot list staff, but can pick a barber without seeing contact details', async () => {
    expect((await api('get', '/api/staff', { token: customerA, tenant: 'salon-a' })).status).toBe(403);
    const r = await api('get', '/api/staff/barbers', { token: customerA, tenant: 'salon-a' });
    expect(r.status).toBe(200);
    expect(r.body.barbers.map((b) => b.name)).toEqual(expect.arrayContaining(['Ali', 'Bilal', 'Hamza']));
    expect(JSON.stringify(r.body)).not.toMatch(/phone|email/);
  });
  test('platform endpoints are closed to salon users', async () => {
    expect((await api('get', '/api/admin/salons', { token: ownerA })).status).toBe(403);
  });
  test('public menu is readable without login and includes prices', async () => {
    const r = await api('get', '/api/public/salon', { tenant: 'salon-b' });
    expect(r.status).toBe(200);
    expect(r.body.services.find((s) => s.name === 'Groom package').price).toBe(5000);
    expect(r.body.hours.find((h) => h.weekday === 0).is_closed).toBe(true);
  });
});
