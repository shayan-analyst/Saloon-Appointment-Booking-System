// Resolves the salon (tenant) from the request: x-tenant header (dev, tests, API clients)
// or the subdomain of the Host header (salon-a.groomslot.com). FR-PLT-04.
const cfg = require('../config');
const { withPlatform } = require('../db/pool');

function slugFromRequest(req) {
  const h = req.headers['x-tenant'];
  if (h) return String(h).toLowerCase();
  const host = (req.headers.host || '').split(':')[0].toLowerCase();
  if (host.endsWith('.' + cfg.platformDomain)) {
    const sub = host.slice(0, -(cfg.platformDomain.length + 1));
    if (sub && sub !== 'www' && sub !== 'admin' && !sub.includes('.')) return sub;
  }
  if (host.endsWith('.localhost')) return host.slice(0, -'.localhost'.length);
  return null;
}

async function resolveTenant(req, _res, next) {
  try {
    const slug = slugFromRequest(req);
    req.tenant = null;
    if (slug) {
      const r = await withPlatform((c) => c.query('SELECT * FROM resolve_tenant($1)', [slug]));
      if (r.rowCount) req.tenant = { id: r.rows[0].tenant_id, slug: r.rows[0].slug, name: r.rows[0].salon_name, status: r.rows[0].status };
    }
    req.tenantSlug = slug;
    next();
  } catch (e) { next(e); }
}

// Routes that must be served for one active salon
function requireTenant(req, _res, next) {
  const { HttpError } = require('../errors');
  if (!req.tenant) return next(new HttpError(404, 'Salon not found. Check the salon address.'));
  if (req.tenant.status === 'Removed') return next(new HttpError(404, 'Salon not found. Check the salon address.'));
  if (req.tenant.status === 'Pending') return next(new HttpError(403, 'This salon is waiting for approval.'));
  if (req.tenant.status === 'Suspended') return next(new HttpError(403, 'This salon is suspended. Please contact the platform.'));
  next();
}
module.exports = { resolveTenant, requireTenant, slugFromRequest };
