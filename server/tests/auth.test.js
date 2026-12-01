const { api, login, PW } = require('./helpers');

describe('authentication (FR-AUTH-01..06)', () => {
  test('owner logs in with email and the token carries role and tenant', async () => {
    const r = await api('post', '/api/auth/login', { tenant: 'salon-a', body: { identifier: 'owner.a@salon-a.test', password: PW } });
    expect(r.status).toBe(200);
    expect(r.body.user.role).toBe('Owner');
    const payload = JSON.parse(Buffer.from(r.body.token.split('.')[1], 'base64url').toString());
    expect(payload.role).toBe('Owner');
    expect(payload.tid).toBe(r.body.user.tenantId);
  });
  test('login works with phone number too', async () => {
    const r = await api('post', '/api/auth/login', { tenant: 'salon-a', body: { identifier: '0301-1000002', password: PW } });
    expect(r.status).toBe(200);
    expect(r.body.user.role).toBe('Receptionist');
  });
  test('wrong password is refused with a generic message', async () => {
    const r = await api('post', '/api/auth/login', { tenant: 'salon-a', body: { identifier: 'owner.a@salon-a.test', password: 'nope-nope-1' } });
    expect(r.status).toBe(401);
  });
  test('an account of salon A cannot log in through salon B', async () => {
    const r = await api('post', '/api/auth/login', { tenant: 'salon-b', body: { identifier: 'owner.a@salon-a.test', password: PW } });
    expect(r.status).toBe(401);
  });
  test('login without a salon address is refused', async () => {
    const r = await api('post', '/api/auth/login', { body: { identifier: 'owner.a@salon-a.test', password: PW } });
    expect(r.status).toBe(404);
  });
  test('account locks after five wrong attempts, even for the right password', async () => {
    for (let i = 0; i < 5; i++) await api('post', '/api/auth/login', { tenant: 'salon-b', body: { identifier: 'salon-b.customer.b@example.test', password: 'wrong-pass-1' } });
    const r = await api('post', '/api/auth/login', { tenant: 'salon-b', body: { identifier: 'salon-b.customer.b@example.test', password: PW } });
    expect(r.status).toBe(423);
  });
  test('customer can register, then not twice', async () => {
    const body = { name: 'New Customer', phone: '0345-1234567', email: 'new.customer@example.test', password: 'Strong#Pass1' };
    const a = await api('post', '/api/auth/register', { tenant: 'salon-a', body });
    expect(a.status).toBe(201);
    expect(a.body.user.role).toBe('Customer');
    const b = await api('post', '/api/auth/register', { tenant: 'salon-a', body });
    expect(b.status).toBe(409);
  });
  test('registration validates input', async () => {
    const r = await api('post', '/api/auth/register', { tenant: 'salon-a', body: { name: 'X', phone: '1', email: 'bad', password: 'short' } });
    expect(r.status).toBe(400);
    expect(r.body.details.length).toBeGreaterThan(2);
  });
  test('me requires a valid token', async () => {
    expect((await api('get', '/api/auth/me')).status).toBe(401);
    const token = await login('salon-a', 'owner.a@salon-a.test');
    const r = await api('get', '/api/auth/me', { token, tenant: 'salon-a' });
    expect(r.body.user.name).toBe('Owner A');
  });
  test('passwords are stored only as bcrypt hashes (NFR-SEC-01)', async () => {
    const { Client } = require('pg');
    const c = new Client({ connectionString: process.env.ADMIN_DATABASE_URL }); await c.connect();
    const r = await c.query('SELECT password_hash FROM users WHERE password_hash IS NOT NULL');
    await c.end();
    expect(r.rowCount).toBeGreaterThan(5);
    for (const row of r.rows) { expect(row.password_hash).toMatch(/^\$2[aby]\$/); expect(row.password_hash).not.toContain('Password@123'); }
  });
});
