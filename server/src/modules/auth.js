const express = require('express');
const bcrypt = require('bcryptjs');
const cfg = require('../config');
const { HttpError, bad, conflict } = require('../errors');
const { withPlatform, withTenant } = require('../db/pool');
const { sign, loadTenant, anyAuth, tenantAuth } = require('../middleware/context');
const { z } = require('../lib/util');
const r = express.Router();

// All workspaces a user can enter: owner/staff of a salon, or a customer of a salon
async function workspaces(c, userId) {
  return (await c.query(
    `SELECT t.slug, t.name, t.city, 'staff' AS kind FROM tenant_memberships m JOIN tenants t ON t.id = m.tenant_id
       WHERE m.user_id = $1 AND m.status = 'active' AND t.status IN ('trial','active')
     UNION ALL
     SELECT t.slug, t.name, t.city, 'customer' FROM customers cu JOIN tenants t ON t.id = cu.tenant_id
       WHERE cu.user_id = $1 AND t.status IN ('trial','active')
     ORDER BY kind, name`, [userId])).rows;
}

r.post('/login', loadTenant, async (req, res) => {
  const { email, password } = z.object({ email: z.string().email(), password: z.string().min(1) }).parse(req.body);
  const out = await withPlatform(async (c) => {
    const u = (await c.query('SELECT * FROM users WHERE lower(email) = lower($1)', [email])).rows[0];
    if (!u) return { err: new HttpError(401, 'Email or password is incorrect.') };
    if (u.locked_until && u.locked_until > new Date()) return { err: new HttpError(423, 'Too many wrong attempts. Try again in a few minutes.') };
    if (!(await bcrypt.compare(password, u.password_hash))) {
      const n = u.failed_attempts + 1;
      await c.query('UPDATE users SET failed_attempts = $2, locked_until = $3 WHERE id = $1',
        [u.id, n >= cfg.maxFailedLogins ? 0 : n, n >= cfg.maxFailedLogins ? new Date(Date.now() + cfg.lockMinutes * 60000) : null]);
      return { err: new HttpError(401, 'Email or password is incorrect.') };
    }
    if (u.status !== 'active') return { err: new HttpError(403, 'This account is suspended. Please contact your salon.') };
    await c.query('UPDATE users SET failed_attempts = 0, locked_until = NULL, last_login_at = now() WHERE id = $1', [u.id]);
    return { user: u, workspaces: u.is_super_admin ? [] : await workspaces(c, u.id) };
  });
  // errors are thrown after COMMIT so the failed-attempt counter is kept
  if (out.err) throw out.err;
  const { user, workspaces: ws } = out;
  if (!user.is_super_admin && !ws.length) throw new HttpError(403, 'This account is not linked to an active salon.');
  res.json({ token: sign(user), user: { id: user.id, email: user.email, full_name: user.full_name, is_super_admin: user.is_super_admin }, workspaces: ws });
});

// Customer self-registration for one salon
r.post('/register', loadTenant, async (req, res) => {
  if (!req.tenant || !['trial', 'active'].includes(req.tenant.status)) throw new HttpError(404, 'Salon not found.');
  const b = z.object({ full_name: z.string().min(2).max(120), email: z.string().email(), phone: z.string().min(7).max(30), password: z.string().min(8).max(72) }).parse(req.body);
  const hash = await bcrypt.hash(b.password, cfg.bcryptRounds);
  const user = await withPlatform(async (c) => {
    if ((await c.query('SELECT 1 FROM users WHERE lower(email) = lower($1)', [b.email])).rowCount) throw conflict('An account with this email already exists. Please log in.');
    const u = (await c.query('INSERT INTO users(email, password_hash, full_name, phone) VALUES ($1,$2,$3,$4) RETURNING *', [b.email, hash, b.full_name, b.phone])).rows[0];
    const ex = await c.query('SELECT id FROM customers WHERE tenant_id = $1 AND phone = $2', [req.tenant.id, b.phone]);
    if (ex.rowCount) await c.query('UPDATE customers SET user_id = $1, email = $2 WHERE id = $3 AND user_id IS NULL', [u.id, b.email, ex.rows[0].id]);
    else await c.query('INSERT INTO customers(tenant_id, user_id, full_name, phone, email) VALUES ($1,$2,$3,$4,$5)', [req.tenant.id, u.id, b.full_name, b.phone, b.email]);
    return u;
  });
  res.status(201).json({ token: sign(user), user: { id: user.id, email: user.email, full_name: user.full_name } });
});

r.get('/workspaces', anyAuth, async (req, res) => {
  res.json(req.user.isSuperAdmin ? [] : await withPlatform((c) => workspaces(c, req.user.id)));
});

// Who am I here: profile, role names, permission keys with branch scope, plan
r.get('/me', ...tenantAuth, async (req, res) => {
  const a = req.access;
  const extra = await req.db(async (c) => {
    const branches = (await c.query(`SELECT id, branch_code, name FROM branches WHERE status = 'active' ORDER BY branch_code`)).rows;
    const mine = a.staffId ? (await c.query('SELECT b.id, b.branch_code, b.name FROM staff_branches sb JOIN branches b ON b.id = sb.branch_id WHERE sb.staff_id = $1 ORDER BY b.branch_code', [a.staffId])).rows : [];
    return { branches, mine };
  });
  const permissions = {};
  for (const [k, v] of a.perms) permissions[k] = v === null ? 'all' : [...v];
  res.json({
    user: { id: req.user.id, email: req.user.email, full_name: req.user.fullName, phone: req.user.phone, is_super_admin: req.user.isSuperAdmin },
    tenant: { slug: req.tenant.slug, name: req.tenant.name, plan: req.tenant.plan_code, plan_name: req.tenant.plan_name, features: req.tenant.features },
    is_owner: a.isOwner, roles: a.roles, designation: a.designation, staff_id: a.staffId, customer_id: a.customerId,
    permissions, my_branches: a.isOwner ? extra.branches : extra.mine, all_branches: extra.branches,
  });
});

r.post('/password', ...anyAuth, async (req, res) => {
  const b = z.object({ current: z.string(), next: z.string().min(8).max(72) }).parse(req.body);
  await withPlatform(async (c) => {
    const u = (await c.query('SELECT password_hash FROM users WHERE id = $1', [req.user.id])).rows[0];
    if (!(await bcrypt.compare(b.current, u.password_hash))) throw bad('Current password is incorrect.');
    await c.query('UPDATE users SET password_hash = $2 WHERE id = $1', [req.user.id, await bcrypt.hash(b.next, cfg.bcryptRounds)]);
  });
  res.json({ ok: true });
});
module.exports = r;
