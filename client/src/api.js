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
  const res = await fetch(BASE + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  if (raw) return res;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.error || 'Request failed', res.status, data);
  return data;
}
export const qs = (o) => { const p = new URLSearchParams(); Object.entries(o).forEach(([k, v]) => v != null && v !== '' && p.set(k, v)); const s = p.toString(); return s ? '?' + s : ''; };
