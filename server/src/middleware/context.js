// Request context: resolves the salon from X-Tenant, authenticates the JWT, and computes the
// caller's permissions from role assignments (permission keys + branch scope) on every request.
const jwt = require('jsonwebtoken');
const cfg = require('../config');
const { HttpError } = require('../errors');
const { withTenant, withPlatform } = require('../db/pool');

const sign = (u) => jwt.sign({ sub: u.id, sa: !!u.is_super_admin }, cfg.jwtSecret, { expiresIn: cfg.jwtExpires });

function slugOf(req) {
  const h = req.headers['x-tenant'];
  if (h) return String(h).toLowerCase();
  const host = (req.headers.host || '').split(':')[0].toLowerCase();
  if (host.endsWith('.' + cfg.platformDomain)) {
    const sub = host.slice(0, -(cfg.platformDomain.length + 1));
    if (sub && !['www', 'admin', 'api'].includes(sub) && !sub.includes('.')) return sub;
  }
  return null;
}

// Loads the salon named by X-Tenant (with its plan). Does not fail when absent.
async function loadTenant(req, _res, next) {
  try {
    const slug = slugOf(req);
    req.tenant = null;
    if (slug) {
      const r = await withPlatform((c) => c.query(
        `SELECT t.id, t.slug, t.name, t.status, t.city, t.description, p.code AS plan_code, p.name AS plan_name, p.branch_limit, p.staff_per_branch_limit, p.features
           FROM tenants t JOIN saas_plans p ON p.id = t.plan_id WHERE t.slug = $1`, [slug]));
      if (r.rowCount) req.tenant = r.rows[0];
    }
    next();
  } catch (e) { next(e); }
}

function needTenant(req, _res, next) {
  if (!req.tenant) return next(new HttpError(404, 'Salon not found. Check the salon address.'));
  next();
}
function activeTenant(req, _res, next) {
  if (req.tenant && ['suspended', 'cancelled'].includes(req.tenant.status) && !req.user?.isSuperAdmin)
    return next(new HttpError(403, 'This salon is suspended. Please contact GroomSlots support.'));
  next();
}

// Permission model (FR: role templates + custom roles). perms: key -> null (all branches) | Set(branchIds)
function buildAccess(rows, isOwner) {
  const perms = new Map();
  const roles = new Set();
  for (const r of rows) {
    roles.add(r.code);
    if (r.permission_key == null) continue;
    const cur = perms.get(r.permission_key);
    if (r.branch_id == null) perms.set(r.permission_key, null);
    else if (cur !== null) perms.set(r.permission_key, (cur || new Set()).add(r.branch_id));
  }
  return {
    perms, roles: [...roles], isOwner,
    can(key, branchId) {
      if (this.isPlatform) return true;
      if (!perms.has(key)) return false;
      const s = perms.get(key);
      return s === null || branchId == null || s.has(branchId);
    },
    // null = every branch, [] = none, otherwise the branch ids this permission covers
    branches(key) {
      if (this.isPlatform) return null;
      if (!perms.has(key)) return [];
      const s = perms.get(key);
      return s === null ? null : [...s];
    },
  };
}

async function authenticate(req, _res, next) {
  try {
    const h = req.headers.authorization || '';
    if (!h.startsWith('Bearer ')) throw new HttpError(401, 'Please log in first.');
    let p;
    try { p = jwt.verify(h.slice(7), cfg.jwtSecret); } catch { throw new HttpError(401, 'Your session has expired. Please log in again.'); }
    const u = await withPlatform((c) => c.query('SELECT id, email, full_name, phone, status, is_super_admin FROM users WHERE id = $1', [p.sub]));
    if (!u.rowCount || u.rows[0].status !== 'active') throw new HttpError(401, 'This account is no longer active.');
    const user = u.rows[0];
    req.user = { id: user.id, email: user.email, fullName: user.full_name, phone: user.phone, isSuperAdmin: user.is_super_admin };
    if (user.is_super_admin) {
      req.access = buildAccess([], true); req.access.isPlatform = true;
      req.db = (fn) => (req.tenant ? withTenant(req.tenant.id, fn) : withPlatform(fn));
      req.platformDb = (fn) => withPlatform(fn);
      return next();
    }
    req.platformDb = null;
    if (!req.tenant) return next(); // account-level routes (e.g. workspaces) need no salon
    if (['suspended', 'cancelled'].includes(req.tenant.status)) throw new HttpError(403, 'This salon is suspended. Please contact GroomSlots support.');
    const tid = req.tenant.id;
    req.db = (fn) => withTenant(tid, fn);
    const a = await withTenant(tid, async (c) => {
      const m = await c.query('SELECT is_owner, status FROM tenant_memberships WHERE user_id = $1', [user.id]);
      const sp = await c.query('SELECT id, job_designation, employee_code, status FROM staff_profiles WHERE user_id = $1', [user.id]);
      const cu = await c.query('SELECT id FROM customers WHERE user_id = $1', [user.id]);
      let rows = [];
      if (m.rowCount && m.rows[0].status === 'active' && (!sp.rowCount || sp.rows[0].status === 'active')) {
        rows = (await c.query(
          `SELECT r.code, ura.branch_id, p.permission_key
             FROM user_role_assignments ura JOIN roles r ON r.id = ura.role_id
             LEFT JOIN role_permissions rp ON rp.role_id = r.id LEFT JOIN permissions p ON p.id = rp.permission_id
            WHERE ura.user_id = $1 AND ura.valid_from <= now() AND (ura.valid_to IS NULL OR ura.valid_to > now())`, [user.id])).rows;
      }
      return { m: m.rows[0], sp: sp.rows[0], customerId: cu.rows[0]?.id, rows };
    });
    if (a.sp && a.sp.status !== 'active') throw new HttpError(403, 'Your staff account is ' + a.sp.status + '. Please contact the owner.');
    if (!a.m && !a.customerId) throw new HttpError(403, 'This account has no access to this salon.');
    if (a.m && a.m.status !== 'active') throw new HttpError(403, 'Your access to this salon is not active.');
    req.access = buildAccess(a.rows, !!a.m?.is_owner);
    req.access.staffId = a.sp?.id || null;
    req.access.designation = a.sp?.job_designation || (a.m?.is_owner ? 'Owner' : null);
    req.access.customerId = a.customerId || null;
    req.access.isStaff = !!a.m;
    next();
  } catch (e) { next(e); }
}

// Route guards
// Several routers share the /api prefix; run the (database-backed) auth chain only once per request
const seq = (...fns) => (req, res, next) => {
  if (req._authed) return next();
  let i = 0;
  const step = (err) => {
    if (err) return next(err);
    if (i === fns.length) { req._authed = true; return next(); }
    fns[i++](req, res, step);
  };
  step();
};
const tenantAuth = [seq(loadTenant, needTenant, authenticate, activeTenant)];
const anyAuth = [loadTenant, authenticate];
const need = (...keys) => (req, _res, next) =>
  keys.some((k) => req.access.can(k)) ? next() : next(new HttpError(403, 'Your role does not allow this action.'));
const needStaff = (req, _res, next) => (req.access.isStaff || req.access.isPlatform ? next() : next(new HttpError(403, 'Staff access only.')));
const needCustomer = (req, _res, next) => (req.access.customerId ? next() : next(new HttpError(403, 'Customer account required.')));
const needSuper = (req, _res, next) => (req.user.isSuperAdmin ? next() : next(new HttpError(403, 'Super Admin only.')));
// Throws unless the caller holds `key` for `branchId`
const guardBranch = (req, key, branchId) => {
  if (!req.access.can(key, branchId)) throw new HttpError(403, 'You do not have access to this branch for this action.');
};

module.exports = { sign, loadTenant, needTenant, activeTenant, authenticate, tenantAuth, anyAuth, need, needStaff, needCustomer, needSuper, guardBranch, buildAccess };
