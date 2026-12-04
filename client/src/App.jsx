import React, { useEffect, useState } from 'react';
import { API_URL, api } from './api.js';
import { load, save, DAYS } from './ui.jsx';
import Customer from './Customer.jsx';
import Owner from './Owner.jsx';
import Platform from './Platform.jsx';
import { DayDesk, BarberDesk } from './Staff.jsx';
import { PackagesAdmin } from './Packages.jsx';
import { Tabs } from './ui.jsx';
import { Notifications, RegisterSalon, FeedbackList } from './Extras.jsx';

const ROLE_LABEL = { Admin: 'Super Owner', Owner: 'Owner', Receptionist: 'Receptionist', Barber: 'Barber', Customer: 'Customer' };

export default function App() {
  const [slug, setSlug] = useState(load('slug', ''));
  const [platform, setPlatform] = useState(load('platform', false));
  const [session, setSession] = useState(load('session', null));
  const [salon, setSalon] = useState(null); const [error, setError] = useState('');

  const loadSalon = () => api('/api/public/salon', { tenant: slug }).then(setSalon).catch((e) => setError(e.message));
  useEffect(() => { if (!slug || platform || !API_URL) return; setError(''); setSalon(null); loadSalon(); }, [slug, platform]); // eslint-disable-line

  const logout = () => { setSession(null); save('session', null); };
  const choose = (s) => { setSlug(s); save('slug', s); setPlatform(false); save('platform', false); logout(); };
  const goPlatform = () => { setPlatform(true); save('platform', true); setSlug(''); save('slug', ''); logout(); };
  const onLogin = (s) => { setSession(s); save('session', s); };
  const home = () => { setPlatform(false); save('platform', false); setSlug(''); save('slug', ''); logout(); setSalon(null); setError(''); };

  return (
    <div className="shell">
      <header>
        <h1 onClick={home} style={{ cursor: 'pointer' }}>GroomSlot</h1>
        <span className="salon">{platform ? 'Platform' : salon?.salon.name}</span>
        {session && slug && !platform && <Notifications slug={slug} session={session} />}
        {session && <button className="link" onClick={logout}>{ROLE_LABEL[session.user.role]}: {session.user.name} - log out</button>}
      </header>
      {!API_URL && <div className="card warn"><b>Backend not connected.</b> Set <code>VITE_API_URL</code> in the hosting settings and redeploy.</div>}
      {error && <div className="card warn">{error}</div>}

      {!slug && !platform && <Picker onPick={choose} onPlatform={goPlatform} />}
      {platform && !session && <Login title="Super Owner login" path="/api/auth/admin/login" onLogin={onLogin} />}
      {platform && session?.user.role === 'Admin' && <Platform session={session} />}

      {slug && !platform && salon && (<>
        {!session && <><Menu salon={salon} /><Login title="Log in" path="/api/auth/login" tenant={slug} onLogin={onLogin} /></>}
        {session && <Role slug={slug} salon={salon} session={session} reload={loadSalon} />}
      </>)}
    </div>
  );
}

function Role({ slug, salon, session, reload }) {
  switch (session.user.role) {
    case 'Customer': return <Customer slug={slug} salon={salon} session={session} />;
    case 'Receptionist': return <Reception slug={slug} salon={salon} session={session} />;
    case 'Barber': return <BarberDesk slug={slug} session={session} />;
    case 'Owner': return <Owner slug={slug} salon={salon} session={session} reloadSalon={reload} />;
    default: return <div className="card warn">This account type cannot use a salon page.</div>;
  }
}

function Reception({ slug, salon, session }) {
  const [t, setT] = useState('day');
  return (<><Tabs tabs={[['day', 'Bookings'], ['pk', 'Packages'], ['fb', 'Feedback']]} value={t} onChange={setT} />{t === 'day' && <DayDesk slug={slug} session={session} salon={salon} />}{t === 'pk' && <PackagesAdmin slug={slug} session={session} />}{t === 'fb' && <FeedbackList slug={slug} session={session} />}</>);
}

function Picker({ onPick, onPlatform }) {
  const [v, setV] = useState(''); const [reg, setReg] = useState(false);
  if (reg) return <RegisterSalon onBack={() => setReg(false)} />;
  return (<>
    <form className="card" onSubmit={(e) => { e.preventDefault(); if (v.trim()) onPick(v.trim().toLowerCase()); }}>
      <h2>Find your salon</h2>
      <div className="chips">{['xypex-studio', 'groomslots'].map((s) => <button type="button" key={s} className="chip" onClick={() => onPick(s)}>{s}</button>)}</div>
      <label>Salon code<input value={v} onChange={(e) => setV(e.target.value)} placeholder="e.g. groomslots" /></label>
      <button className="primary">Continue</button>
    </form>
    <p className="muted">Own a salon? <button className="link" onClick={() => setReg(true)}>Register it on GroomSlot</button> | Application owner? <button className="link" onClick={onPlatform}>Super Owner login</button></p></>);
}

function Menu({ salon }) {
  const [b, setB] = useState(salon.branches?.[0]?.id);
  return (<div className="card"><h2>Services</h2>
    <ul className="plain">{salon.services.map((s) => <li className="row" key={s.id}><span>{s.name} <small>{s.duration_min} min</small></span><b>Rs {s.price}</b></li>)}</ul>
    <h3>Branches and hours</h3>
    {salon.branches.length > 1 && <div className="chips">{salon.branches.map((x) => <button key={x.id} className={b === x.id ? 'chip on' : 'chip'} onClick={() => setB(x.id)}>{x.name}</button>)}</div>}
    {salon.branches.filter((x) => x.id === b).map((x) => <small key={x.id} className="muted">{x.address} {x.phone}</small>)}
    <ul className="plain">{salon.hours.filter((h) => h.branch_id === b).map((h) => <li className="row" key={h.weekday}><span>{DAYS[h.weekday]}</span><span>{h.is_closed ? 'Closed' : `${h.open_time} - ${h.close_time}`}</span></li>)}</ul></div>);
}

function Login({ title, path, tenant, onLogin }) {
  const [identifier, setI] = useState(''); const [password, setP] = useState(''); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const go = async (e) => { e.preventDefault(); setBusy(true); setErr(''); try { onLogin(await api(path, { method: 'POST', tenant, body: { identifier, password } })); } catch (x) { setErr(x.message); } finally { setBusy(false); } };
  return (<form className="card" onSubmit={go}><h2>{title}</h2>
    <label>Email or phone<input value={identifier} onChange={(e) => setI(e.target.value)} autoComplete="username" /></label>
    <label>Password<input type="password" value={password} onChange={(e) => setP(e.target.value)} autoComplete="current-password" /></label>
    {err && <p className="err">{err}</p>}<button className="primary" disabled={busy}>{busy ? 'Please wait...' : 'Log in'}</button></form>);
}
