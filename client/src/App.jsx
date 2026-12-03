import React, { useEffect, useState } from 'react';
import { API_URL, api } from './api.js';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage may be blocked */ } };
const today = () => new Date().toLocaleDateString('en-CA');

export default function App() {
  const [slug, setSlug] = useState(load('slug', ''));
  const [session, setSession] = useState(load('session', null)); // {token, user}
  const [salon, setSalon] = useState(null);
  const [error, setError] = useState('');
  const [view, setView] = useState('book');

  useEffect(() => {
    if (!slug || !API_URL) return;
    setError(''); setSalon(null);
    api('/api/public/salon', { tenant: slug }).then(setSalon).catch((e) => setError(e.message));
  }, [slug]);

  const logout = () => { setSession(null); save('session', null); };
  const chooseSalon = (s) => { setSlug(s); save('slug', s); logout(); };

  return (
    <div className="shell">
      <header>
        <h1>GroomSlot</h1>
        {salon && <span className="salon">{salon.salon.name}</span>}
        {session && <button className="link" onClick={logout}>Log out ({session.user.name})</button>}
      </header>

      {!API_URL && (
        <div className="card warn">
          <b>Backend not connected.</b> This build has no <code>VITE_API_URL</code>. Set it to the API address in the hosting settings and redeploy.
        </div>
      )}

      {!slug && <SalonPicker onPick={chooseSalon} />}
      {slug && (
        <p className="muted">
          Salon: <b>{slug}</b> <button className="link" onClick={() => chooseSalon('')}>change</button>
        </p>
      )}
      {error && <div className="card warn">{error}</div>}

      {salon && !session && <><Menu salon={salon} /><Login slug={slug} onLogin={(s) => { setSession(s); save('session', s); }} /></>}
      {salon && session && (
        <>
          <nav>
            <button className={view === 'book' ? 'on' : ''} onClick={() => setView('book')}>Book</button>
            <button className={view === 'mine' ? 'on' : ''} onClick={() => setView('mine')}>My bookings</button>
          </nav>
          {session.user.role !== 'Customer' && <div className="card muted">Staff screens (reception, barber, owner) are coming in the next sprint. Booking tools below are for customers.</div>}
          {view === 'book' ? <Book slug={slug} salon={salon} session={session} onDone={() => setView('mine')} /> : <Mine slug={slug} session={session} />}
        </>
      )}
    </div>
  );
}

function SalonPicker({ onPick }) {
  const [v, setV] = useState('');
  return (
    <form className="card" onSubmit={(e) => { e.preventDefault(); if (v.trim()) onPick(v.trim().toLowerCase()); }}>
      <h2>Find your salon</h2>
      <label>Salon code<input value={v} onChange={(e) => setV(e.target.value)} placeholder="e.g. salon-a" /></label>
      <button className="primary">Continue</button>
    </form>
  );
}

function Menu({ salon }) {
  return (
    <div className="card">
      <h2>Services</h2>
      <ul className="plain">{salon.services.map((s) => <li key={s.id}><span>{s.name} <small>{s.duration_min} min</small></span><b>Rs {s.price}</b></li>)}</ul>
      <h3>Opening hours</h3>
      <ul className="plain">{salon.hours.map((h) => <li key={h.weekday}><span>{DAYS[h.weekday]}</span><span>{h.is_closed ? 'Closed' : `${h.open_time} - ${h.close_time}`}</span></li>)}</ul>
    </div>
  );
}

function Login({ slug, onLogin }) {
  const [identifier, setI] = useState(''); const [password, setP] = useState(''); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const go = async (e) => {
    e.preventDefault(); setBusy(true); setErr('');
    try { onLogin(await api('/api/auth/login', { method: 'POST', tenant: slug, body: { identifier, password } })); }
    catch (x) { setErr(x.message); } finally { setBusy(false); }
  };
  return (
    <form className="card" onSubmit={go}>
      <h2>Log in</h2>
      <label>Email or phone<input value={identifier} onChange={(e) => setI(e.target.value)} autoComplete="username" /></label>
      <label>Password<input type="password" value={password} onChange={(e) => setP(e.target.value)} autoComplete="current-password" /></label>
      {err && <p className="err">{err}</p>}
      <button className="primary" disabled={busy}>{busy ? 'Please wait...' : 'Log in'}</button>
    </form>
  );
}

function Book({ slug, salon, session, onDone }) {
  const [picked, setPicked] = useState([]);
  const [date, setDate] = useState(today());
  const [slots, setSlots] = useState(null);
  const [time, setTime] = useState('');
  const [barber, setBarber] = useState('auto');
  const [msg, setMsg] = useState(''); const [conflict, setConflict] = useState(null);
  const opts = { token: session.token, tenant: slug };

  useEffect(() => {
    setSlots(null); setTime(''); setMsg('');
    if (!picked.length) return;
    api(`/api/availability?date=${date}&service_ids=${picked.join(',')}&barber_id=${barber}`, opts).then(setSlots).catch((e) => setMsg(e.message));
  }, [picked, date, barber]); // eslint-disable-line

  const barbers = slots ? [...new Map(slots.slots.flatMap((s) => s.barbers).map((b) => [b.id, b])).values()] : [];
  const submit = async () => {
    setMsg(''); setConflict(null);
    try {
      const body = { service_ids: picked, date, time, barber_id: barber === 'auto' ? 'auto' : Number(barber) };
      const r = await api('/api/bookings', { method: 'POST', ...opts, body });
      if (r.booking.status === 'Pending Payment') {
        await api(`/api/bookings/${r.booking.id}/pay-advance`, { method: 'POST', ...opts, body: {} });
      }
      onDone();
    } catch (e) { setMsg(e.message); if (e.status === 409) setConflict(e.data); }
  };

  return (
    <div className="card">
      <h2>Book a slot</h2>
      <div className="chips">
        {salon.services.map((s) => (
          <button key={s.id} type="button" className={picked.includes(s.id) ? 'chip on' : 'chip'}
            onClick={() => setPicked((p) => (p.includes(s.id) ? p.filter((x) => x !== s.id) : [...p, s.id]))}>{s.name} - Rs {s.price}</button>
        ))}
      </div>
      <label>Date<input type="date" min={today()} value={date} onChange={(e) => setDate(e.target.value)} /></label>
      {slots && (
        <>
          <label>Barber
            <select value={barber} onChange={(e) => setBarber(e.target.value)}>
              <option value="auto">Any available barber</option>
              {barbers.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </label>
          {slots.slots.length === 0 ? <p className="muted">No free time on this day{slots.closed_reason ? ` (${slots.closed_reason.toLowerCase().replace('_', ' ')})` : ''}.</p> : (
            <div className="chips">{slots.slots.map((s) => <button key={s.time} type="button" className={time === s.time ? 'chip on' : 'chip'} onClick={() => setTime(s.time)}>{s.time}</button>)}</div>
          )}
        </>
      )}
      {msg && <p className="err">{msg}</p>}
      {conflict?.alternative_times?.length > 0 && <p className="muted">Free times: {conflict.alternative_times.join(', ')}</p>}
      <button className="primary" disabled={!picked.length || !time} onClick={submit}>Confirm booking</button>
    </div>
  );
}

function Mine({ slug, session }) {
  const [rows, setRows] = useState(null); const [err, setErr] = useState('');
  const opts = { token: session.token, tenant: slug };
  const refresh = () => api('/api/bookings', opts).then((r) => setRows(r.bookings)).catch((e) => setErr(e.message));
  useEffect(() => { refresh(); }, []); // eslint-disable-line
  const cancel = async (id) => { try { await api(`/api/bookings/${id}/cancel`, { method: 'POST', ...opts }); refresh(); } catch (e) { setErr(e.message); } };
  return (
    <div className="card">
      <h2>My bookings</h2>
      {err && <p className="err">{err}</p>}
      {rows && rows.length === 0 && <p className="muted">No bookings yet.</p>}
      <ul className="plain">
        {(rows || []).map((b) => (
          <li key={b.id}>
            <span>{b.date} {b.start} with {b.barber.name}<br /><small>{b.services.map((s) => s.name).join(', ')} - {b.status}{b.balance ? ` - balance Rs ${b.balance}` : ''}</small></span>
            {['Pending Payment', 'Confirmed'].includes(b.status) && <button className="link" onClick={() => cancel(b.id)}>Cancel</button>}
          </li>
        ))}
      </ul>
    </div>
  );
}
