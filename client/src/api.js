// Thin fetch wrapper: token + salon (X-Tenant) are kept in localStorage
const BASE = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '') + '/api';
const store = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* private mode */ } },
};
export const session = {
  token: () => store.get('gs_token'), tenant: () => store.get('gs_tenant'),
  save: (token, tenant) => { store.set('gs_token', token); store.set('gs_tenant', tenant); },
  clear: () => { store.set('gs_token', null); store.set('gs_tenant', null); },
};
export class ApiError extends Error { constructor(m, status, body) { super(m); this.status = status; this.body = body; } }
export async function api(path, { method = 'GET', body, tenant, auth = true, raw } = {}) {
  const h = { 'Content-Type': 'application/json' };
  const t = tenant === undefined ? session.tenant() : tenant;
  if (t) h['X-Tenant'] = t;
  if (auth && session.token()) h.Authorization = 'Bearer ' + session.token();
  let res;
  try { res = await fetch(BASE + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) }); } catch { throw new ApiError('Cannot reach the server. Check your internet connection and try again.', 0, {}); }
  if (raw) return res;
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && auth && session.token() && !path.startsWith('/auth/login')) {
    // Session expired or the account was disabled: sign out cleanly instead of leaving broken screens
    session.clear(); try { localStorage.removeItem('gs_user'); } catch { /* ignore */ }
    if (!location.hash.startsWith('#/login')) location.hash = '#/login?expired=1';
    throw new ApiError('Your session has expired. Please log in again.', 401, data);
  }
  if (!res.ok) throw new ApiError(data.error || (res.status >= 500 ? 'Something went wrong on our side. Please try again.' : 'Request failed'), res.status, data);
  return data;
}
export const qs = (o) => { const p = new URLSearchParams(); Object.entries(o).forEach(([k, v]) => v != null && v !== '' && p.set(k, v)); const s = p.toString(); return s ? '?' + s : ''; };
