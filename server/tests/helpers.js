require('./env');
const request = require('supertest');
const { createApp } = require('../src/app');
const app = createApp();
const PW = 'Password@123';
const api = (method, url, { token, tenant, body } = {}) => {
  let r = request(app)[method](url);
  if (tenant) r = r.set('X-Tenant', tenant);
  if (token) r = r.set('Authorization', `Bearer ${token}`);
  return body ? r.send(body) : r;
};
async function login(tenant, identifier, password = PW) {
  const r = await api('post', '/api/auth/login', { tenant, body: { identifier, password } });
  if (r.status !== 200) throw new Error(`login failed ${identifier}: ${r.status} ${JSON.stringify(r.body)}`);
  return r.body.token;
}
async function adminToken() {
  const r = await api('post', '/api/auth/admin/login', { body: { identifier: 'admin@groomslot.test', password: PW } });
  return r.body.token;
}
module.exports = { api, login, adminToken, PW, app };
