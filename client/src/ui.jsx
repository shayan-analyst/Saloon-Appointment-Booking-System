import React from 'react';
export const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const today = () => new Date().toLocaleDateString('en-CA');
export const rs = (n) => `Rs ${Number(n || 0).toLocaleString()}`;
export const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
export const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage may be blocked */ } };

export function Tabs({ tabs, value, onChange }) {
  return <nav>{tabs.map(([k, l]) => <button key={k} className={value === k ? 'on' : ''} onClick={() => onChange(k)}>{l}</button>)}</nav>;
}
export function Msg({ text, ok }) { return text ? <p className={ok ? 'ok' : 'err'}>{text}</p> : null; }
export function Field({ label, children }) { return <label>{label}{children}</label>; }

// small hook: run an action, show its error
export function useAct() {
  const [msg, setMsg] = React.useState(''); const [busy, setBusy] = React.useState(false);
  const run = async (fn, okText) => { setBusy(true); setMsg(''); try { const r = await fn(); if (okText) setMsg({ ok: okText }); return r; } catch (e) { setMsg(e.message); } finally { setBusy(false); } };
  const text = typeof msg === 'string' ? msg : msg?.ok || '';
  return { run, busy, node: <Msg text={text} ok={typeof msg === 'object'} />, clear: () => setMsg('') };
}

export function BookingRow({ b, showPrice = true, children }) {
  return (
    <li className="row">
      <span>
        <b>{b.start}</b>{b.date ? ` ${b.date}` : ''} - {b.customer?.name || ''} <small className={`st st-${b.status.replace(/\W/g, '')}`}>{b.status}</small><br />
        <small>{b.services.map((s) => s.name).join(', ')} | {b.barber.name}{b.branch?.name ? ` | ${b.branch.name}` : ''}{showPrice && b.total_amount != null ? ` | ${rs(b.total_amount)}${b.balance ? ` (due ${rs(b.balance)})` : ''}` : ''}</small>
      </span>
      <span className="acts">{children}</span>
    </li>
  );
}
