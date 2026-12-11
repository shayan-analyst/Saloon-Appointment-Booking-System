import { useState, useEffect, useCallback, createContext, useContext } from 'react';

export const pkr = (n) => 'PKR ' + Number(n || 0).toLocaleString('en-PK', { maximumFractionDigits: 0 });
export const fmtDate = (d, o = { weekday: 'short', day: 'numeric', month: 'short' }) => d ? new Date(d).toLocaleDateString('en-GB', { timeZone: 'Asia/Karachi', ...o }) : '';
export const fmtTime = (d) => d ? new Date(d).toLocaleTimeString('en-GB', { timeZone: 'Asia/Karachi', hour: '2-digit', minute: '2-digit', hour12: false }) : '';
export const fmtDT = (d) => d ? `${fmtDate(d)}, ${fmtTime(d)}` : '';
export const todayStr = () => new Date(Date.now() + 5 * 3600e3).toISOString().slice(0, 10);
export const addDays = (s, n) => new Date(new Date(s + 'T00:00:00Z').getTime() + n * 864e5).toISOString().slice(0, 10);
export const hhmm = (t) => (t ? String(t).slice(0, 5) : '');
export const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const STATUS = { confirmed: 'b-info', pending_payment: 'b-warn', requested: 'b-warn', checked_in: 'b-warn', in_service: 'b-brass', completed: 'b-ok', cancelled: 'b-bad', no_show: 'b-bad', rejected: 'b-bad', active: 'b-ok', suspended: 'b-bad', deactivated: 'b-bad', trial: 'b-warn', present: 'b-ok', absent: 'b-bad', late: 'b-warn', on_leave: 'b-info', done: 'b-ok', open: 'b-warn', approved: 'b-ok', pending: 'b-warn', visible: 'b-ok', hidden: 'b-bad', flagged: 'b-warn', succeeded: 'b-ok', failed: 'b-bad', refunded: 'b-info' };
export const Badge = ({ s, children }) => <span className={'badge ' + (STATUS[s] || '')}>{children || String(s).replace('_', ' ')}</span>;
export const Stars = ({ n }) => <span className="star">{'★'.repeat(Math.round(n || 0))}<span style={{ opacity: .25 }}>{'★'.repeat(5 - Math.round(n || 0))}</span></span>;

const ToastCtx = createContext(() => {});
const ConfirmCtx = createContext(async () => true);
export const useToast = () => useContext(ToastCtx);
// const ok = await confirm('Delete this role?', { title: 'Delete role', confirmLabel: 'Delete', danger: true })
export const useConfirm = () => useContext(ConfirmCtx);
export function ToastProvider({ children }) {
  const [t, setT] = useState(null); const [dlg, setDlg] = useState(null);
  const show = useCallback((msg, err) => { setT({ msg, err }); setTimeout(() => setT(null), err ? 5000 : 3200); }, []);
  const confirm = useCallback((message, o = {}) => new Promise((resolve) => setDlg({ message, ...o, resolve })), []);
  const close = (v) => { dlg.resolve(v); setDlg(null); };
  return (<ToastCtx.Provider value={show}><ConfirmCtx.Provider value={confirm}>{children}
    {t && <div className={'toast' + (t.err ? ' err' : '')} role="status"><Icon n={t.err ? 'alert' : 'check'} size={16} />{t.msg}</div>}
    {dlg && <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && close(false)}><div className="modal sm" role="alertdialog"><h2 className="mb">{dlg.title || 'Are you sure?'}</h2><p className="muted" style={{ marginTop: 0 }}>{dlg.message}</p>
      <div className="row mt" style={{ justifyContent: 'flex-end' }}><button className="btn ghost" onClick={() => close(false)}>Cancel</button><button className={'btn ' + (dlg.danger ? 'danger' : 'brass')} autoFocus onClick={() => close(true)}>{dlg.confirmLabel || 'Confirm'}</button></div></div></div>}
  </ConfirmCtx.Provider></ToastCtx.Provider>);
}

const ICONS = {
  home: 'M3 11l9-8 9 8M5 10v10h5v-6h4v6h5V10', grid: 'M3 3h7v7H3zM14 3h7v7h-7zM14 14h7v7h-7zM3 14h7v7H3z',
  calendar: 'M5 4h14a2 2 0 012 2v14a2 2 0 01-2 2H5a2 2 0 01-2-2V6a2 2 0 012-2zM3 10h18M8 2v4M16 2v4', list: 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01',
  plus: 'M12 5v14M5 12h14', users: 'M17 21v-2a4 4 0 00-4-4H7a4 4 0 00-4 4v2M10 11a4 4 0 100-8 4 4 0 000 8zM21 21v-2a4 4 0 00-3-3.87M16 3.13a4 4 0 010 7.75',
  user: 'M20 21v-2a4 4 0 00-4-4H8a4 4 0 00-4 4v2M12 11a4 4 0 100-8 4 4 0 000 8z', check: 'M20 6L9 17l-5-5', task: 'M9 11l3 3L22 4M21 12v7a2 2 0 01-2 2H5a2 2 0 01-2-2V5a2 2 0 012-2h11',
  clock: 'M12 22a10 10 0 100-20 10 10 0 000 20zM12 6v6l4 2', scissors: 'M6 9a3 3 0 100-6 3 3 0 000 6zM6 21a3 3 0 100-6 3 3 0 000 6zM20 4L8.12 15.88M14.47 14.48L20 20M8.12 8.12L12 12',
  gift: 'M20 12v10H4V12M2 7h20v5H2zM12 22V7M12 7H7.5a2.5 2.5 0 110-5C11 2 12 7 12 7zM12 7h4.5a2.5 2.5 0 100-5C13 2 12 7 12 7z', star: 'M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01z',
  building: 'M3 21h18M5 21V7l8-4v18M19 21V11l-6-4M9 9h.01M9 12h.01M9 15h.01M9 18h.01', shield: 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z',
  chart: 'M3 3v18h18M7 14l4-4 4 4 5-6', card: 'M3 5h18a1 1 0 011 1v12a1 1 0 01-1 1H3a1 1 0 01-1-1V6a1 1 0 011-1zM2 10h20', scroll: 'M8 21h12a2 2 0 002-2v-2H10v2a2 2 0 11-4 0V5a2 2 0 10-4 0v3h4M19 17V5a2 2 0 00-2-2H4',
  bell: 'M6 8a6 6 0 0112 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.94 1.94 0 003.4 0', inbox: 'M22 12h-6l-2 3h-4l-2-3H2M5.45 5.11L2 12v6a2 2 0 002 2h16a2 2 0 002-2v-6l-3.45-6.89A2 2 0 0016.76 4H7.24a2 2 0 00-1.79 1.11z',
  menu: 'M4 6h16M4 12h16M4 18h16', x: 'M18 6L6 18M6 6l12 12', logout: 'M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4M16 17l5-5-5-5M21 12H9', globe: 'M12 22a10 10 0 100-20 10 10 0 000 20zM2 12h20M12 2a15 15 0 010 20M12 2a15 15 0 000 20',
  layers: 'M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5', chevron: 'M6 9l6 6 6-6', search: 'M21 21l-4.35-4.35M11 19a8 8 0 100-16 8 8 0 000 16z', alert: 'M12 22a10 10 0 100-20 10 10 0 000 20zM12 8v4M12 16h.01',
  arrow: 'M5 12h14M12 5l7 7-7 7', pin: 'M12 22s7-6.2 7-12a7 7 0 10-14 0c0 5.8 7 12 7 12zM12 12a2.5 2.5 0 100-5 2.5 2.5 0 000 5z', money: 'M12 2v20M17 6H9.5a3.5 3.5 0 000 7h5a3.5 3.5 0 010 7H6',
};
export const Icon = ({ n, size = 18 }) => <svg className="ico" viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={ICONS[n] || ICONS.grid} /></svg>;
export const Avatar = ({ name, size = 32 }) => <span className="avatar" style={{ width: size, height: size, fontSize: size * 0.4 }}>{String(name || '?').split(' ').filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase()}</span>;

// Human sentence for an audit-log row
export function auditText(r) {
  const d = r.details || r.metadata || {}; const [area, verb] = String(r.action).split('.');
  const q = (v) => (v ? ` “${v}”` : '');
  const m = {
    'service.created': () => `Created service${q(d.name)}${d.price ? ` at ${pkr(d.price)}` : ''}`, 'service.updated': () => `Updated service (${(d.fields || []).join(', ')})`,
    'employee.created': () => `Added ${d.designation || 'staff member'}${q(d.name)}`, 'role.created': () => `Created role${q(d.name)}`, 'role.updated': () => 'Changed role permissions', 'role.deleted': () => 'Deleted a role', 'role.assigned': () => 'Changed role assignments',
    'branch.created': () => `Opened branch${q(d.name)}`, 'branch.updated': () => `Updated branch (${(d.fields || []).join(', ')})`, 'package.created': () => `Created membership package${q(d.name)}`, 'package.updated': () => 'Updated a membership package',
    'payment.recorded': () => `Recorded ${pkr(d.amount)} by ${String(d.method || '').replace('_', ' ')}`, 'payment.refunded': () => `Refunded ${pkr(d.amount)}${d.reason ? ` (${d.reason})` : ''}`, 'membership.sold': () => 'Sold a membership',
    'shifts.updated': () => 'Updated weekly shifts', 'employee.skills': () => `Set ${d.count} service skills`, 'availability.override': () => `Availability change (${d.kind})`,
  }[r.action];
  if (m) return m();
  if (area === 'review') return `Review ${verb}`; if (area === 'timeoff') return `Time off ${verb}`; if (area === 'employee') return `Employee ${verb}`; if (area === 'plan') return `Plan ${verb}`;
  const clean = Object.entries(d).filter(([, v]) => v != null && typeof v !== 'object' && !/^[0-9a-f]{8}-/.test(String(v))).map(([k, v]) => `${k.replace(/_/g, ' ')}: ${v}`).join(' · ');
  return `${area.charAt(0).toUpperCase() + area.slice(1)} ${verb || ''}${clean ? ` · ${clean}` : ''}`.trim();
}

// Loads data with loading/error state: const { data, loading, error, reload } = useLoad(() => api(...), [deps])
export function useLoad(fn, deps = []) {
  const [s, setS] = useState({ data: null, loading: true, error: null });
  const load = useCallback(() => { setS((p) => ({ ...p, loading: true })); fn().then((data) => setS({ data, loading: false, error: null })).catch((error) => setS({ data: null, loading: false, error })); }, deps); // eslint-disable-line
  useEffect(() => { load(); }, [load]);
  return { ...s, reload: load, setData: (data) => setS((p) => ({ ...p, data })) };
}
export const Load = ({ s, children }) => s.loading && !s.data ? <Skeleton /> : s.error ? <div className="card errbox"><Icon n="alert" /> <span>{s.error.message}</span> <button className="btn sm ghost" onClick={s.reload}>Try again</button></div> : children(s.data);

export function Modal({ title, onClose, children, wide }) {
  useEffect(() => { const f = (e) => e.key === 'Escape' && onClose(); document.addEventListener('keydown', f); return () => document.removeEventListener('keydown', f); }, [onClose]);
  return (
    <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={'modal' + (wide ? ' wide' : '')} role="dialog" aria-label={title}>
        <div className="row between mb"><h2>{title}</h2><button className="iconbtn" onClick={onClose} aria-label="Close"><Icon n="x" /></button></div>{children}
      </div>
    </div>
  );
}
export const Field = ({ label, children, hint, error }) => <div className={'field' + (error ? ' has-err' : '')}><label>{label}</label>{children}{error ? <div className="ferr">{error}</div> : hint && <div className="fhint">{hint}</div>}</div>;
export const Stat = ({ label, value, sub, icon }) => <div className="stat">{icon && <span className="sico"><Icon n={icon} size={18} /></span>}<div className="l">{label}</div><div className="v">{value}</div>{sub && <div className="s">{sub}</div>}</div>;
export const Tabs = ({ tabs, value, onChange }) => <div className="tabs">{tabs.map(([k, l]) => <button key={k} className={'tab' + (value === k ? ' on' : '')} onClick={() => onChange(k)}>{l}</button>)}</div>;
export const Empty = ({ children = 'Nothing here yet.' }) => <div className="empty">{children}</div>;
export const Skeleton = () => <div className="skel-wrap"><div className="skel" style={{ width: '34%', height: 26 }} /><div className="grid g4">{[0, 1, 2, 3].map((i) => <div key={i} className="skel" style={{ height: 86 }} />)}</div><div className="skel" style={{ height: 220 }} /></div>;
export const Bars = ({ data, k, label, fmt = (v) => v }) => {
  const max = Math.max(1, ...data.map((d) => Number(d[k])));
  return <div><div className="bars">{data.map((d, i) => <div key={i} title={`${label(d)}: ${fmt(d[k])}`} style={{ height: Math.max(2, 130 * Number(d[k]) / max) }} />)}</div>
    <div className="row between small muted mt8"><span>{label(data[0] || {})}</span><span>{label(data[data.length - 1] || {})}</span></div></div>;
};
export const PageHead = ({ title, sub, children }) => <div className="top"><div><h1>{title}</h1>{sub && <div className="muted">{sub}</div>}</div><div className="row wrap">{children}</div></div>;
