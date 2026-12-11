import { useState, useEffect, createContext, useContext, useCallback } from 'react';
import { api, session } from './api';
import { ToastProvider, Load, useLoad } from './ui.jsx';
import { Landing, SalonPage, LoginPage, BookingPage } from './pages/Public.jsx';
import { CustomerApp } from './pages/Customer.jsx';
import { StaffApp } from './pages/StaffShell.jsx';
import { AdminApp } from './pages/Admin.jsx';

// ---- tiny hash router
const parse = () => { const h = window.location.hash.slice(1) || '/'; const [path, q] = h.split('?'); return { path, query: Object.fromEntries(new URLSearchParams(q || '')) }; };
export const go = (p) => { window.location.hash = p; };
export function useRoute() {
  const [r, setR] = useState(parse());
  useEffect(() => { const f = () => { setR(parse()); window.scrollTo(0, 0); }; window.addEventListener('hashchange', f); return () => window.removeEventListener('hashchange', f); }, []);
  return r;
}

// ---- auth context
const AuthCtx = createContext(null);
export const useAuth = () => useContext(AuthCtx);
const readUser = () => { try { return JSON.parse(localStorage.getItem('gs_user')); } catch { return null; } };

function AuthProvider({ children }) {
  const [user, setUser] = useState(session.token() ? readUser() : null);
  const [me, setMe] = useState(null);
  const [booting, setBooting] = useState(!!session.token());
  const loadMe = useCallback(async () => {
    if (!session.token()) { setMe(null); setBooting(false); return; }
    const u = readUser();
    if (u?.is_super_admin) { setMe({ user: u, is_super_admin: true, permissions: {} }); setBooting(false); return; }
    try { setMe(await api('/auth/me')); } catch { session.clear(); setUser(null); setMe(null); }
    setBooting(false);
  }, []);
  useEffect(() => { loadMe(); }, [loadMe]);
  const login = async (email, password) => {
    const r = await api('/auth/login', { method: 'POST', body: { email, password }, tenant: null, auth: false });
    session.save(r.token, r.workspaces[0]?.slug || null);
    try { localStorage.setItem('gs_user', JSON.stringify(r.user)); } catch { /* ignore */ }
    setUser(r.user); setBooting(true); await loadMe();
    return r;
  };
  const logout = () => { session.clear(); setUser(null); setMe(null); go('/'); };
  const can = (k) => !!me && (me.is_super_admin || k in (me.permissions || {}));
  return <AuthCtx.Provider value={{ user, me, booting, login, logout, can, reload: loadMe }}>{children}</AuthCtx.Provider>;
}

function Redirect({ to }) { useEffect(() => { go(to); }, [to]); return null; }

function Router() {
  const { path, query } = useRoute();
  const { me, booting } = useAuth();
  if (booting) return <div className="spin">Loading…</div>;
  if (path === '/login') return <LoginPage redirect={query.redirect} expired={query.expired} />;
  if (path.startsWith('/app')) {
    if (!me) return <Redirect to={'/login?redirect=' + encodeURIComponent(path)} />;
    if (me.is_super_admin) return <AdminApp path={path} />;
    const isStaff = me.is_owner || me.staff_id || Object.keys(me.permissions || {}).length > 0;
    return isStaff && !me.customer_id ? <StaffApp path={path} /> : <CustomerApp path={path} />;
  }
  const m = path.match(/^\/s\/([a-z0-9-]+)(\/book)?$/);
  if (m) return m[2] ? <BookingPage slug={m[1]} /> : <SalonPage slug={m[1]} />;
  return <Landing />;
}
export default function App() {
  return <ToastProvider><AuthProvider><Router /></AuthProvider></ToastProvider>;
}
