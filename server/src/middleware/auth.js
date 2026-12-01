const jwt = require('jsonwebtoken');
const cfg = require('../config');
const { HttpError } = require('../errors');
const { withTenant, withPlatform } = require('../db/pool');

const sign = (user) => jwt.sign({ sub: user.user_id, tid: user.tenant_id, role: user.role }, cfg.jwtSecret, { expiresIn: cfg.jwtExpires });

// Verifies the token. The tenant comes from the signed token, never from the client body.
// If the request also names a salon (header/subdomain) it must be the same one.
function authenticate(req, _res, next) {
  const h = req.headers.authorization || '';
  if (!h.startsWith('Bearer ')) return next(new HttpError(401, 'Please log in first.'));
  let p;
  try { p = jwt.verify(h.slice(7), cfg.jwtSecret); } catch { return next(new HttpError(401, 'Your session has expired. Please log in again.')); }
  if (p.role !== 'Admin') {
    if (req.tenant && req.tenant.id !== p.tid) return next(new HttpError(403, 'This account belongs to a different salon.'));
    req.tenantId = p.tid;
  }
  req.user = { id: p.sub, tenantId: p.tid, role: p.role };
  // db(fn): runs fn(client) in a transaction scoped to the user's salon (or platform for Admin)
  req.db = p.role === 'Admin' ? (fn) => withPlatform(fn) : (fn) => withTenant(p.tid, fn);
  next();
}

// Re-check on every request that the user and salon are still active (suspended salon, deactivated staff)
async function checkActive(req, _res, next) {
  try {
    if (req.user.role === 'Admin') return next();
    const r = await req.db((c) => c.query('SELECT u.status, t.status AS tstatus FROM users u JOIN tenants t ON t.tenant_id = u.tenant_id WHERE u.user_id = $1', [req.user.id]));
    if (!r.rowCount || r.rows[0].status !== 'Active') return next(new HttpError(401, 'This account is no longer active.'));
    if (r.rows[0].tstatus !== 'Active') return next(new HttpError(403, 'This salon is not active.'));
    next();
  } catch (e) { next(e); }
}
const requireAuth = [authenticate, checkActive];

const requireRole = (...roles) => (req, _res, next) =>
  roles.includes(req.user.role) ? next() : next(new HttpError(403, 'Your role cannot do this.'));

module.exports = { sign, requireAuth, requireRole };
