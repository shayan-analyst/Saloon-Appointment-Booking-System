import React, { useEffect, useState, useCallback } from 'react';
import { api } from './api.js';
import { Tabs, today, rs, useAct, BookingRow } from './ui.jsx';

// Day list shared by Owner and Receptionist; the barber gets a reduced one below
export function DayDesk({ slug, session, salon, owner }) {
  const opts = { token: session.token, tenant: slug };
  const [date, setDate] = useState(today()); const [branch, setBranch] = useState('');
  const [rows, setRows] = useState([]); const [walk, setWalk] = useState(false); const a = useAct();
  const refresh = useCallback(() => api(`/api/bookings?date=${date}${branch ? `&branch_id=${branch}` : ''}`, opts).then((r) => setRows(r.bookings)).catch((e) => a.run(async () => { throw e; })), [date, branch]); // eslint-disable-line
  useEffect(() => { refresh(); }, [refresh]);
  const act = (id, path, body) => a.run(async () => { await api(`/api/bookings/${id}/${path}`, { method: 'POST', ...opts, body: body || {} }); refresh(); });
  return (
    <div className="card">
      <h2>Bookings</h2>
      <div className="inline">
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        {owner && salon.branches.length > 1 && <select value={branch} onChange={(e) => setBranch(e.target.value)}><option value="">All branches</option>{salon.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>}
        <button className="primary" onClick={() => setWalk(!walk)}>{walk ? 'Close' : 'Walk-in'}</button>
      </div>
      {a.node}
      {walk && <WalkIn slug={slug} session={session} salon={salon} owner={owner} date={date} onDone={() => { setWalk(false); refresh(); }} />}
      {!rows.length && <p className="muted">Nothing booked for this day.</p>}
      <ul className="plain">{rows.map((b) => (
        <BookingRow key={b.id} b={b}>
          {b.status === 'Pending Payment' && <button className="link" onClick={() => act(b.id, 'payments', { amount: b.total_amount - b.paid_total > 0 ? Math.round(b.total_amount * 0.3) : 1, method: 'cash', type: 'advance' })}>Take advance</button>}
          {b.status === 'Confirmed' && <button className="link" onClick={() => act(b.id, 'check-in')}>Check in</button>}
          {b.status === 'Confirmed' && <button className="link" onClick={() => act(b.id, 'no-show')}>No-show</button>}
          {b.balance > 0 && !['Cancelled', 'No-show', 'Pending Payment'].includes(b.status) && <button className="link" onClick={() => act(b.id, 'payments', { amount: b.balance, method: 'cash', type: 'final' })}>Cash {rs(b.balance)}</button>}
          {['Pending Payment', 'Confirmed', 'Waiting'].includes(b.status) && <button className="link" onClick={() => act(b.id, 'cancel')}>Cancel</button>}
        </BookingRow>))}</ul>
    </div>
  );
}

function WalkIn({ slug, session, salon, owner, date, onDone }) {
  const opts = { token: session.token, tenant: slug };
  const [f, setF] = useState({ name: '', phone: '', branch: salon.branches.length === 1 ? salon.branches[0].id : '' });
  const [picked, setPicked] = useState([]); const [time, setTime] = useState(''); const [slots, setSlots] = useState(null); const a = useAct();
  const needBranch = owner && salon.branches.length > 1;
  const bq = needBranch ? `&branch_id=${f.branch}` : '';
  useEffect(() => { setSlots(null); setTime(''); if (!picked.length || (needBranch && !f.branch)) return; api(`/api/availability?date=${date}&service_ids=${picked.join(',')}${bq}`, opts).then(setSlots).catch(() => {}); }, [picked, date, f.branch]); // eslint-disable-line
  const go = () => a.run(async () => {
    await api('/api/bookings/walk-in', { method: 'POST', ...opts, body: { customer: { name: f.name, phone: f.phone }, service_ids: picked, date, time, ...(needBranch ? { branch_id: Number(f.branch) } : {}) } });
    onDone();
  });
  return (
    <div className="card inner">
      <h3>New walk-in</h3>
      <div className="inline"><input placeholder="Customer name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /><input placeholder="Phone" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></div>
      {needBranch && <select value={f.branch} onChange={(e) => setF({ ...f, branch: e.target.value })}><option value="">Branch</option>{salon.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>}
      <div className="chips">{salon.services.map((s) => <button key={s.id} type="button" className={picked.includes(s.id) ? 'chip on' : 'chip'} onClick={() => setPicked((p) => (p.includes(s.id) ? p.filter((x) => x !== s.id) : [...p, s.id]))}>{s.name}</button>)}</div>
      {slots && (slots.slots.length ? <div className="chips">{slots.slots.map((s) => <button key={s.time} type="button" className={time === s.time ? 'chip on' : 'chip'} onClick={() => setTime(s.time)}>{s.time}</button>)}</div> : <p className="muted">No free time.</p>)}
      {a.node}
      <button className="primary" disabled={a.busy || !f.name || !f.phone || !picked.length || !time} onClick={go}>Add walk-in</button>
    </div>
  );
}

export function BarberDesk({ slug, session }) {
  const opts = { token: session.token, tenant: slug };
  const [date, setDate] = useState(today()); const [rows, setRows] = useState([]); const [alerts, setAlerts] = useState([]); const a = useAct();
  const refresh = useCallback(() => api(`/api/bookings?date=${date}`, opts).then((r) => setRows(r.bookings)).catch((e) => a.run(async () => { throw e; })), [date]); // eslint-disable-line
  useEffect(() => { refresh(); }, [refresh]);
  useEffect(() => { const t = setInterval(() => api('/api/bookings/alerts/upcoming', opts).then((r) => setAlerts(r.alerts)).catch(() => {}), 20000); api('/api/bookings/alerts/upcoming', opts).then((r) => setAlerts(r.alerts)).catch(() => {}); return () => clearInterval(t); }, []); // eslint-disable-line
  const act = (id, path) => a.run(async () => { await api(`/api/bookings/${id}/${path}`, { method: 'POST', ...opts, body: {} }); refresh(); });
  return (<>
    {alerts.map((b) => <div key={b.id} className="card alert"><b>Starting soon:</b> {b.start} - {b.customer?.name} - {b.services.map((s) => s.name).join(', ')}</div>)}
    <div className="card"><h2>My schedule</h2>
      <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />{a.node}
      {!rows.length && <p className="muted">No bookings for this day.</p>}
      <ul className="plain">{rows.map((b) => (
        <BookingRow key={b.id} b={b} showPrice={false}>
          {['Confirmed', 'Waiting'].includes(b.status) && <button className="link" onClick={() => act(b.id, 'start')}>Start</button>}
          {b.status === 'In Progress' && <button className="link" onClick={() => act(b.id, 'complete')}>Complete</button>}
        </BookingRow>))}</ul>
    </div></>);
}
