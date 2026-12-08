const request = require('supertest');
const app = require('../src/app');
const PASSWORD = '@12345678';
const api = () => request(app);
async function login(email, slug) {
  const r = await api().post('/api/auth/login').set('X-Tenant', slug || '').send({ email, password: PASSWORD });
  if (r.status !== 200) throw new Error(`login ${email} -> ${r.status} ${JSON.stringify(r.body)}`);
  return { token: r.body.token, slug: r.body.workspaces?.[0]?.slug || slug };
}
// authenticated request builder bound to a user and salon
async function as(email, slug) {
  const { token, slug: s } = await login(email, slug);
  const h = (req) => (s ? req.set('X-Tenant', s) : req).set('Authorization', `Bearer ${token}`);
  return { get: (u) => h(api().get(u)), post: (u, b) => h(api().post(u)).send(b), put: (u, b) => h(api().put(u)).send(b), patch: (u, b) => h(api().patch(u)).send(b), del: (u) => h(api().delete(u)) };
}
// next open weekday (not Friday for Evolve) at least n days ahead, as YYYY-MM-DD
function futureDate(n = 3) {
  const d = new Date(Date.now() + n * 864e5 + 5 * 3600e3);
  while ([5].includes(d.getUTCDay())) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}
module.exports = { api, login, as, futureDate, PASSWORD };
