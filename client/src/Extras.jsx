import React, { useEffect, useState } from 'react';
import { api } from './api.js';
import { DAYS, today, useAct } from './ui.jsx';

export function Stars({ value, on }) {
  return <span className="stars">{[1, 2, 3, 4, 5].map((n) => <button type="button" key={n} className={n <= value ? 'star on' : 'star'} onClick={() => on(n)} aria-label={`${n} stars`}>★</button>)}</span>;
}

// Customer: move a booking to another time (FR-UPD-01)
export function Reschedule({ b, opts, done }) {
  const [date, setDate] = useState(b.date); const [slots, setSlots] = useState(null); const [time, setTime] = useState(''); const a = useAct();
  useEffect(() => { setTime(''); setSlots(null); api(`/api/availability?date=${date}&branch_id=${b.branch.id}&service_ids=${b.services.map((s) => s.id).join(',')}&barber_id=${b.barber.id}`, opts).then(setSlots).catch(() => {}); }, [date]); // eslint-disable-line
  return (<div className="card inner"><b>Change time with {b.barber.name}</b>
    <input type="date" min={today()} value={date} onChange={(e) => setDate(e.target.value)} />
    {slots && (slots.slots.length ? <div className="chips">{slots.slots.map((s) => <button key={s.time} type="button" className={time === s.time ? 'chip on' : 'chip'} onClick={() => setTime(s.time)}>{s.time}</button>)}</div> : <p className="muted">No free time with this barber that day.</p>)}
    {a.node}<button className="primary" disabled={!time || a.busy} onClick={() => a.run(async () => { await api(`/api/bookings/${b.id}/reschedule`, { method: 'POST', ...opts, body: { date, time } }); done(); })}>Move booking</button></div>);
}

// Customer: rate a completed visit (FR-FDB-01)
export function Rate({ b, opts, done }) {
  const [s, setS] = useState(5); const [r, setR] = useState(5); const [t, setT] = useState(''); const a = useAct();
  return (<div className="card inner"><b>How was your visit?</b>
    <div className="inline"><span>Service</span><Stars value={s} on={setS} /></div><div className="inline"><span>{b.barber.name}</span><Stars value={r} on={setR} /></div>
    <input placeholder="Comment (optional)" maxLength={500} value={t} onChange={(e) => setT(e.target.value)} />{a.node}
    <button className="primary" disabled={a.busy} onClick={() => a.run(async () => { await api('/api/feedback', { method: 'POST', ...opts, body: { booking_id: b.id, service_rating: s, barber_rating: r, comment: t || undefined } }); done(); })}>Send feedback</button></div>);
}

// Owner and receptionist: what customers said
export function FeedbackList({ slug, session }) {
  const opts = { token: session.token, tenant: slug }; const [d, setD] = useState(null); const a = useAct();
  useEffect(() => { api('/api/feedback', opts).then(setD).catch((e) => a.run(async () => { throw e; })); }, []); // eslint-disable-line
  if (!d) return <div className="card">{a.node || 'Loading...'}</div>;
  return (<><div className="tiles"><div className="tile"><small>Service rating</small><b>{d.summary.service ?? '-'}</b></div><div className="tile"><small>Barber rating</small><b>{d.summary.barber ?? '-'}</b></div><div className="tile"><small>Reviews</small><b>{d.summary.n}</b></div></div>
    <div className="card"><h2>By barber</h2>{!d.per_barber.length && <p className="muted">No feedback yet.</p>}<ul className="plain">{d.per_barber.map((x) => <li className="row" key={x.id}><span>{x.name}</span><span><b>{x.avg_rating}</b> ★ ({x.n})</span></li>)}</ul></div>
    <div className="card"><h2>Comments</h2><ul className="plain">{d.feedback.map((f) => <li className="row" key={f.id}><span><b>{f.customer}</b> <small>{f.date} | {f.barber} | {f.branch}</small><br /><small>{f.comment || 'No comment'}</small></span><span>{f.service_rating} / {f.barber_rating} ★</span></li>)}</ul></div></>);
}

// Owner: a barber's weekly shift, break and days off (FR-STF-02)
export function ScheduleEditor({ s, opts, done }) {
  const base = [0, 1, 2, 3, 4, 5, 6].map((d) => { const x = (s.schedule || []).find((y) => y.weekday === d); return x ? { ...x, on: true } : { weekday: d, start_time: '10:00', end_time: '20:00', break_start: '', break_end: '', on: false }; });
  const [rows, setRows] = useState(base); const [off, setOff] = useState({ off_date: today(), reason: '' }); const a = useAct();
  const set = (i, k, v) => setRows(rows.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  const save = () => a.run(async () => { await api(`/api/staff/${s.id}/schedule`, { method: 'PUT', ...opts, body: { days: rows.filter((r) => r.on).map((r) => ({ weekday: r.weekday, start_time: r.start_time, end_time: r.end_time, ...(r.break_start && r.break_end ? { break_start: r.break_start, break_end: r.break_end } : {}) })) } }); done(); }, 'Schedule saved.');
  return (<div className="card inner"><b>Weekly shift: {s.name}</b>
    {rows.map((r, i) => <div className="inline" key={r.weekday}><span className="day">{DAYS[r.weekday]}</span><label className="chk"><input type="checkbox" checked={r.on} onChange={(e) => set(i, 'on', e.target.checked)} />works</label>
      {r.on && <><input type="time" value={r.start_time} onChange={(e) => set(i, 'start_time', e.target.value)} /><input type="time" value={r.end_time} onChange={(e) => set(i, 'end_time', e.target.value)} /><input type="time" title="break start" value={r.break_start || ''} onChange={(e) => set(i, 'break_start', e.target.value)} /><input type="time" title="break end" value={r.break_end || ''} onChange={(e) => set(i, 'break_end', e.target.value)} /></>}</div>)}
    <small className="muted">Times in order: start, end, break start, break end.</small>{a.node}<button className="primary" onClick={save}>Save shift</button>
    <div className="inline"><input type="date" value={off.off_date} onChange={(e) => setOff({ ...off, off_date: e.target.value })} /><input placeholder="Reason" value={off.reason} onChange={(e) => setOff({ ...off, reason: e.target.value })} />
      <button className="link" onClick={() => a.run(async () => { await api(`/api/staff/${s.id}/days-off`, { method: 'POST', ...opts, body: off }); }, 'Day off added.')}>Add day off</button></div></div>);
}

// Owner: public holidays for the whole salon (FR-TEN-01)
export function Holidays({ opts, reload }) {
  const [d, setD] = useState({ holiday_date: today(), label: '' }); const [list, setList] = useState([]); const a = useAct();
  const load = () => api('/api/settings', opts).then((r) => setList(r.holidays));
  useEffect(() => { load(); }, []); // eslint-disable-line
  return (<div className="card"><h2>Holidays</h2>
    <div className="inline"><input type="date" value={d.holiday_date} onChange={(e) => setD({ ...d, holiday_date: e.target.value })} /><input placeholder="Label (e.g. Eid)" value={d.label} onChange={(e) => setD({ ...d, label: e.target.value })} /><button className="primary" onClick={() => a.run(async () => { await api('/api/settings/holidays', { method: 'POST', ...opts, body: d }); load(); })}>Add</button></div>{a.node}
    <ul className="plain">{list.map((h) => <li className="row" key={h.holiday_id}><span>{h.holiday_date} {h.label}</span><button className="link" onClick={() => a.run(async () => { await api(`/api/settings/holidays/${h.holiday_id}`, { method: 'DELETE', ...opts }); load(); })}>Remove</button></li>)}</ul></div>);
}

// Bell with unread count (FR-NTF)
export function Notifications({ slug, session }) {
  const opts = { token: session.token, tenant: slug }; const [d, setD] = useState({ notifications: [], unread: 0 }); const [open, setOpen] = useState(false);
  const load = () => api('/api/notifications', opts).then(setD).catch(() => {});
  useEffect(() => { load(); const t = setInterval(load, 30000); return () => clearInterval(t); }, []); // eslint-disable-line
  const read = async (n) => { if (!n.is_read) { await api(`/api/notifications/${n.id}/read`, { method: 'POST', ...opts }).catch(() => {}); load(); } };
  return (<><button className="link" onClick={() => { setOpen(!open); load(); }}>Notifications{d.unread ? ` (${d.unread})` : ''}</button>
    {open && <div className="card notes"><ul className="plain">{!d.notifications.length && <li className="muted">Nothing yet.</li>}{d.notifications.map((n) => <li key={n.id} className={n.is_read ? 'row' : 'row unread'} onClick={() => read(n)}><span>{n.message}<br /><small>{new Date(n.created_at).toLocaleString()}</small></span></li>)}</ul></div>}</>);
}

// Public: a salon owner asks to join the platform (FR-PLT-01); the Super Owner approves
export function RegisterSalon({ onBack }) {
  const [f, setF] = useState({ salon_name: '', slug: '', name: '', email: '', phone: '', password: '' }); const [done, setDone] = useState(false); const a = useAct();
  const u = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const go = (e) => { e.preventDefault(); a.run(async () => { await api('/api/salons/register', { method: 'POST', body: { salon_name: f.salon_name, slug: f.slug.toLowerCase(), owner: { name: f.name, email: f.email, phone: f.phone, password: f.password } } }); setDone(true); }); };
  if (done) return <div className="card ok-card"><h2>Request received</h2><p>Your salon is waiting for approval by the platform owner. You can log in once it is approved.</p><button className="primary" onClick={onBack}>Back</button></div>;
  return (<form className="card" onSubmit={go}><h2>Register your salon</h2>
    <input required placeholder="Salon name" value={f.salon_name} onChange={u('salon_name')} /><input required placeholder="Address code (letters, digits, dashes)" value={f.slug} onChange={u('slug')} />
    <h3>Owner</h3><input required placeholder="Your name" value={f.name} onChange={u('name')} /><input required type="email" placeholder="Email" value={f.email} onChange={u('email')} />
    <input required placeholder="Phone (0300-1234567)" value={f.phone} onChange={u('phone')} /><input required type="password" placeholder="Password (min 8)" value={f.password} onChange={u('password')} />
    {a.node}<button className="primary" disabled={a.busy}>Send request</button> <button type="button" className="link" onClick={onBack}>Cancel</button></form>);
}
