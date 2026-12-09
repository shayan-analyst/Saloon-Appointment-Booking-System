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
export const useToast = () => useContext(ToastCtx);
export function ToastProvider({ children }) {
  const [t, setT] = useState(null);
  const show = useCallback((msg, err) => { setT({ msg, err }); setTimeout(() => setT(null), 3500); }, []);
  return <ToastCtx.Provider value={show}>{children}{t && <div className={'toast' + (t.err ? ' err' : '')}>{t.msg}</div>}</ToastCtx.Provider>;
}

// Loads data with loading/error state: const { data, loading, error, reload } = useLoad(() => api(...), [deps])
export function useLoad(fn, deps = []) {
  const [s, setS] = useState({ data: null, loading: true, error: null });
  const load = useCallback(() => { setS((p) => ({ ...p, loading: true })); fn().then((data) => setS({ data, loading: false, error: null })).catch((error) => setS({ data: null, loading: false, error })); }, deps); // eslint-disable-line
  useEffect(() => { load(); }, [load]);
  return { ...s, reload: load, setData: (data) => setS((p) => ({ ...p, data })) };
}
export const Load = ({ s, children }) => s.loading && !s.data ? <div className="spin">Loading…</div> : s.error ? <div className="card" style={{ color: 'var(--bad)' }}>{s.error.message}</div> : children(s.data);

export const Modal = ({ title, onClose, children, wide }) => (
  <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
    <div className={'modal' + (wide ? ' wide' : '')}>
      <div className="row between mb"><h2>{title}</h2><button className="btn ghost sm" onClick={onClose}>Close</button></div>{children}
    </div>
  </div>
);
export const Field = ({ label, children, hint }) => <div className="field"><label>{label}</label>{children}{hint && <div className="small muted mt8">{hint}</div>}</div>;
export const Stat = ({ label, value, sub }) => <div className="stat"><div className="l">{label}</div><div className="v">{value}</div>{sub && <div className="s">{sub}</div>}</div>;
export const Tabs = ({ tabs, value, onChange }) => <div className="tabs">{tabs.map(([k, l]) => <button key={k} className={'tab' + (value === k ? ' on' : '')} onClick={() => onChange(k)}>{l}</button>)}</div>;
export const Empty = ({ children = 'Nothing here yet.' }) => <div className="empty">{children}</div>;
export const Bars = ({ data, k, label, fmt = (v) => v }) => {
  const max = Math.max(1, ...data.map((d) => Number(d[k])));
  return <div><div className="bars">{data.map((d, i) => <div key={i} title={`${label(d)}: ${fmt(d[k])}`} style={{ height: Math.max(2, 130 * Number(d[k]) / max) }} />)}</div>
    <div className="row between small muted mt8"><span>{label(data[0] || {})}</span><span>{label(data[data.length - 1] || {})}</span></div></div>;
};
export const PageHead = ({ title, sub, children }) => <div className="top"><div><h1>{title}</h1>{sub && <div className="muted">{sub}</div>}</div><div className="row wrap">{children}</div></div>;
