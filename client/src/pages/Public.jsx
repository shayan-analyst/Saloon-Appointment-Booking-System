import { useState, useEffect, useRef } from 'react';
import { api, qs, session } from '../api';
import { useAuth, go } from '../App.jsx';
import { Load, useLoad, pkr, fmtDate, Stars, Badge, Field, useToast, addDays, todayStr, DAYS, hhmm, Icon, Empty } from '../ui.jsx';

export const PublicNav = () => {
  const { me, logout } = useAuth();
  return (
    <div className="pubnav">
      <a className="logo" href="#/"><span className="mark">G</span>Groom<b>Slots</b></a>
      <div className="row gap8">
        {me ? <><a className="btn ghost sm" href="#/app">My account</a><button className="btn sm" onClick={logout}>Log out</button></> : <a className="btn sm" href="#/login">Log in</a>}
      </div>
    </div>
  );
};

export function Landing() {
  const s = useLoad(() => api('/public/salons', { tenant: null, auth: false }));
  const [q, setQ] = useState('');
  const feats = [['calendar', 'Only real free times', 'Shifts, breaks, time off and existing bookings are checked live, so customers can never double-book a chair.'],
    ['users', 'A screen for every role', 'Owners, managers, front desk, barbers and cleaners each see exactly what they need and nothing more.'],
    ['card', 'Advance payments & memberships', 'Hold a slot until the advance is paid, sell packages and apply member discounts automatically.'],
    ['chart', 'Branches and reports', 'Run several branches from one login with sales, attendance and rating reports.']];
  return (
    <div className="pub">
      <PublicNav />
      <div className="hero">
        <div><span className="badge b-brass">Men’s grooming, made simple</span>
          <h1 style={{ marginTop: 14 }}>Book a barber, stylist or spa slot in <span className="accent">under a minute.</span></h1>
          <p>Pick a salon, choose your services and professional, and see only the times that are genuinely free. No calls, no waiting.</p>
          <div className="row wrap"><a className="btn brass lg" href="#salons" onClick={(e) => { e.preventDefault(); document.getElementById('salons')?.scrollIntoView({ behavior: 'smooth' }); }}>Find a salon <Icon n="arrow" size={16} /></a><a className="btn ghost lg" href="#/login">Salon owner? Log in</a></div></div>
        <div className="herocard" aria-hidden="true"><div className="row"><Icon n="calendar" size={20} /><b style={{ color: '#fff' }}>Choose a time that suits you</b></div>
          <div style={{ color: '#a7d9d3', fontSize: 13, marginTop: 4 }}>Haircut + Beard trim · 55 min · with any available barber</div>
          <div className="slotrow">{['10:00', '10:30', '11:15', '12:00', '14:30', '15:15', '16:00', '17:45'].map((t, i) => <span key={t} className={i === 2 ? 'on' : ''}>{t}</span>)}</div>
          <div className="row between" style={{ marginTop: 18, borderTop: '1px solid #ffffff2b', paddingTop: 14 }}><span>Confirmed instantly</span><Icon n="check" size={18} /></div></div>
      </div>
      <div className="feat">{feats.map(([i, t, d]) => <div className="card" key={t}><span className="fi"><Icon n={i} size={19} /></span><h3>{t}</h3><div className="muted small">{d}</div></div>)}</div>
      <div id="salons" className="row between wrap mb" style={{ marginTop: 34 }}><div><h2 style={{ fontSize: 22 }}>Salons on GroomSlots</h2><div className="muted small">Choose one to see services, prices and book.</div></div>
        <div className="searchbox"><Icon n="search" size={16} /><input placeholder="Search by name or city" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search salons" /></div></div>
      <Load s={s}>{(all) => { const list = all.filter((t) => (t.name + ' ' + (t.city || '')).toLowerCase().includes(q.toLowerCase())); return list.length ? (
        <div className="grid g3 mb">
          {list.map((t) => (
            <a key={t.slug} href={`#/s/${t.slug}`} className="card" style={{ color: 'inherit' }}>
              <div className="row between"><h2>{t.name}</h2><span className="small" style={{ whiteSpace: 'nowrap' }}><Stars n={t.rating} /> <b>{t.rating || 'New'}</b>{t.review_count ? <span className="muted"> ({t.review_count})</span> : null}</span></div>
              <div className="muted small mt8"><Icon n="pin" size={13} /> {t.city} · {t.branch_count} branch{t.branch_count > 1 ? 'es' : ''}</div>
              <p className="small" style={{ margin: '10px 0' }}>{t.description}</p>
              <div className="row between small"><span className="muted">{(t.branches || []).map((b) => b.name).slice(0, 2).join(' · ')}{(t.branches || []).length > 2 ? ' …' : ''}</span>{t.from_price != null && <b>from {pkr(t.from_price)}</b>}</div>
            </a>
          ))}
        </div>) : <div className="card mb"><Empty>No salon matches “{q}”.</Empty></div>; }}</Load>
      <div className="cta"><div><h3>Own a salon?</h3><div>Run bookings, staff, shifts, memberships and reports from one dashboard. Plans start free.</div></div><a className="btn brass lg" href="#/login">Log in to your salon</a></div>
    </div>
  );
}

export function SalonPage({ slug }) {
  const s = useLoad(() => api('/public/salon', { tenant: slug, auth: false }), [slug]);
  return (
    <div className="pub">
      <PublicNav />
      <Load s={s}>{(d) => {
        const cats = [...new Set(d.services.map((x) => x.category))];
        return (<>
          <div className="row between wrap mb">
            <div><h1>{d.salon.name}</h1><div className="muted">{d.salon.city} · <Stars n={d.rating.rating} /> {d.rating.rating || '–'} ({d.rating.count} reviews)</div></div>
            <a className="btn brass" href={`#/s/${slug}/book`}>Book an appointment</a>
          </div>
          <p className="muted" style={{ maxWidth: 680 }}>{d.salon.description}</p>
          <h2 className="mt">Branches</h2>
          <div className="grid g3 mt8">{d.branches.map((b) => (
            <div className="card" key={b.id}><h3>{b.name}</h3><div className="small muted">{b.address}</div><div className="small muted">{b.phone}</div>
              <div className="small mt8">Open {hhmm(b.hours?.find((h) => !h.closed)?.open)}–{hhmm(b.hours?.find((h) => !h.closed)?.close)}{b.hours?.some((h) => h.closed) ? ` · closed ${b.hours.filter((h) => h.closed).map((h) => DAYS[h.weekday]).join(', ')}` : ''}</div>
              {b.policy?.advance_required && <div className="small mt8"><Badge s="warn">{b.policy.advance_percent}% advance</Badge></div>}
              <div className="small muted mt8">Free cancellation up to {b.policy?.cancel_window_hrs}h before.</div>
            </div>))}</div>
          <h2 className="mt">Services &amp; prices</h2>
          <div className="grid g3 mt8">{cats.map((c) => (
            <div className="card" key={c}><h3>{c}</h3>{d.services.filter((x) => x.category === c).map((x) => (
              <div key={x.id} className="row between small mt8"><span>{x.name} <span className="muted">· {x.duration_min} min</span></span><b>{pkr(x.price_pkr)}</b></div>))}</div>))}</div>
          <h2 className="mt">Our team</h2>
          <div className="grid g4 mt8">{d.team.slice(0, 12).map((p) => (
            <div className="card" key={p.id}><b>{p.full_name}</b><div className="small muted">{p.job_designation}</div>{p.rating && <div className="small"><Stars n={p.rating} /> {p.rating}</div>}</div>))}</div>
          {d.packages.length > 0 && <><h2 className="mt">Memberships</h2>
            <div className="grid g4 mt8">{d.packages.map((p) => (<div className="card" key={p.id}><b>{p.name}</b><div className="muted small">{p.benefits}</div><div className="mt8"><b>{pkr(p.price_pkr)}</b> <span className="small muted">/ {p.validity_days} days</span></div></div>))}</div></>}
          <h2 className="mt">What customers say</h2>
          <div className="grid g2 mt8 mb">{d.reviews.map((r, i) => (<div className="card" key={i}><Stars n={r.rating} /> <b>{r.customer}</b><div className="small">“{r.comment}”</div><div className="small muted">{fmtDate(r.created_at)}</div></div>))}</div>
        </>);
      }}</Load>
    </div>
  );
}

// ---- login page: one-click accounts for the live demo, grouped salon by salon (read from the database, so new salons appear automatically)
const DEMO_PW = '@12345678';
const GROUPS = [['owner', 'Owner'], ['manager', 'Managers'], ['reception', 'Reception'], ['barber', 'Barbers'], ['cleaner', 'Cleaners'], ['other', 'Staff'], ['customer', 'Customers']];
const first = (n) => n.split(' ').slice(0, 2).join(' ');
function Directory({ pick }) {
  const s = useLoad(() => api('/public/directory', { tenant: null, auth: false }), []);
  return (<Load s={s}>{(d) => (<div className="dir">
    {d.platform.length > 0 && <><h4>Application owner <small>Super Admin · all salons</small></h4><div className="grp">{d.platform.map((u) => <button key={u.email} className="dchip sa" title={u.email} onClick={() => pick(u.email)}>{u.name}</button>)}</div></>}
    {d.salons.map((t) => (<div key={t.slug}><h4>{t.name} <small>{t.plan} · {t.city || 'Pakistan'}</small></h4>
      {GROUPS.filter(([k]) => t[k]?.length).map(([k, label]) => (<div className="grp" key={k}><span className="gl">{label}</span>
        {t[k].map((u) => <button key={u.email} className="dchip" title={u.email} onClick={() => pick(u.email)}>{first(u.name)}{u.branches && <small>{u.branches.split(', ').length > 1 ? 'all' : u.branches}</small>}</button>)}</div>))}</div>))}
  </div>)}</Load>);
}
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
function PasswordInput({ value, onChange, inputRef, autoComplete = 'current-password', ...rest }) {
  const [show, setShow] = useState(false);
  return <div className="pwrap"><input ref={inputRef} type={show ? 'text' : 'password'} value={value} onChange={onChange} autoComplete={autoComplete} {...rest} /><button type="button" onClick={() => setShow(!show)} tabIndex={-1}>{show ? 'Hide' : 'Show'}</button></div>;
}
export function LoginPage({ redirect, expired }) {
  const { login } = useAuth();
  const [f, setF] = useState({ email: '', password: '' }); const [mode, setMode] = useState('login');
  const [err, setErr] = useState(expired ? 'Your session has expired. Please log in again.' : ''); const [busy, setBusy] = useState(false); const pw = useRef(null);
  const submit = async (e, v = f) => {
    e?.preventDefault(); setErr('');
    if (!EMAIL_RE.test(v.email.trim())) { setErr('Enter a valid email address.'); return null; }
    if (!v.password) { setErr('Enter your password.'); pw.current?.focus(); return null; }
    setBusy(true);
    try { const r = await login(v.email.trim(), v.password); go(redirect || '/app'); return r; } catch (x) { setErr(x.message); return null; } finally { setBusy(false); }
  };
  // Click an account: try the shared demo password once; if that is not its password, ask for it
  const pick = async (email) => {
    setMode('login'); setF({ email, password: DEMO_PW }); setErr('');
    let tried = {}; try { tried = JSON.parse(sessionStorage.getItem('gs_tried') || '{}'); } catch { /* ignore */ }
    if (tried[email]) { setF({ email, password: '' }); setErr('Enter the password for this account.'); pw.current?.focus(); return; }
    try { sessionStorage.setItem('gs_tried', JSON.stringify({ ...tried, [email]: 1 })); } catch { /* ignore */ }
    const r = await submit(null, { email, password: DEMO_PW });
    if (!r) { setF({ email, password: '' }); setErr('This account has its own password. Enter it below.'); pw.current?.focus(); }
  };
  return (
    <div className="login">
      <div className="l">
        <div><a className="logo" href="#/"><span className="mark">G</span>Groom<b>Slots</b></a><h1>Every chair, every slot, every branch.</h1>
          <div className="small" style={{ color: '#9fb4c7', marginTop: 6 }}>Demo: tap any person to sign in as them · password <b style={{ color: '#fff' }}>{DEMO_PW}</b></div></div>
        <Directory pick={pick} />
      </div>
      <div className="r">
        {mode === 'login' ? (
          <form onSubmit={submit} style={{ width: '100%', maxWidth: 380 }} noValidate>
            <h1>Welcome back</h1><p className="muted mb">Log in to manage your salon or your bookings.</p>
            <Field label="Email"><input type="email" autoComplete="username" placeholder="you@example.com" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
            <Field label="Password"><PasswordInput inputRef={pw} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></Field>
            {err && <div className="alert small mb" role="alert" style={{ background: 'var(--bad-l)', borderColor: '#fecaca', color: 'var(--bad)' }}>{err}</div>}
            <button className="btn brass lg" style={{ width: '100%' }} disabled={busy}>{busy ? 'Signing in…' : 'Log in'}</button>
            <div className="small muted mt" style={{ textAlign: 'center' }}>New here? <a href="#" onClick={(e) => { e.preventDefault(); setMode('register'); setErr(''); }}>Create a customer account</a></div>
          </form>) : <Register back={() => setMode('login')} login={login} redirect={redirect} />}
      </div>
    </div>
  );
}
function Register({ back, login, redirect }) {
  const salons = useLoad(() => api('/public/salons', { tenant: null, auth: false }));
  const toast = useToast();
  const [slug, setSlug] = useState(''); const [f, setF] = useState({ full_name: '', email: '', phone: '', password: '' }); const [err, setErr] = useState({}); const [busy, setBusy] = useState(false);
  useEffect(() => { if (!slug && salons.data?.length) setSlug(salons.data[0].slug); }, [salons.data, slug]);
  const check = () => {
    const e = {};
    if (f.full_name.trim().length < 2) e.full_name = 'Enter your full name.';
    if (!EMAIL_RE.test(f.email.trim())) e.email = 'Enter a valid email address.';
    if (f.phone.replace(/\D/g, '').length < 10) e.phone = 'Enter a phone number with at least 10 digits, e.g. 0300 1234567.';
    if (f.password.length < 8) e.password = 'Use at least 8 characters.';
    setErr(e); return !Object.keys(e).length;
  };
  const reg = async (ev) => {
    ev.preventDefault(); if (!check()) return; setBusy(true);
    try { const body = { ...f, full_name: f.full_name.trim(), email: f.email.trim() }; await api('/auth/register', { method: 'POST', body, tenant: slug, auth: false }); await login(body.email, f.password); toast('Account created. Welcome!'); go(redirect || '/app'); }
    catch (x) { const d = x.body?.details; if (d?.length) setErr(Object.fromEntries(d.map((i) => [i.field, i.message]))); else setErr({ form: x.message }); } finally { setBusy(false); }
  };
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  return (<form onSubmit={reg} style={{ width: '100%', maxWidth: 400 }} noValidate>
    <h1>Create your account</h1><p className="muted mb">Book faster and keep all your appointments in one place.</p>
    <Field label="Salon"><select value={slug} onChange={(e) => setSlug(e.target.value)}>{(salons.data || []).map((t) => <option key={t.slug} value={t.slug}>{t.name} · {t.city}</option>)}</select></Field>
    <Field label="Full name" error={err.full_name}><input value={f.full_name} onChange={set('full_name')} autoComplete="name" /></Field>
    <Field label="Email" error={err.email}><input type="email" value={f.email} onChange={set('email')} autoComplete="email" /></Field>
    <Field label="Phone" error={err.phone}><input type="tel" value={f.phone} onChange={set('phone')} placeholder="0300 1234567" autoComplete="tel" /></Field>
    <Field label="Password" error={err.password} hint="At least 8 characters."><PasswordInput value={f.password} onChange={set('password')} autoComplete="new-password" /></Field>
    {err.form && <div className="small mb" style={{ color: 'var(--bad)' }} role="alert">{err.form}</div>}
    <button className="btn brass lg" style={{ width: '100%' }} disabled={busy || !slug}>{busy ? 'Creating…' : 'Create account'}</button>
    <div className="small muted mt" style={{ textAlign: 'center' }}>Already have an account? <a href="#" onClick={(e) => { e.preventDefault(); back(); }}>Log in</a></div></form>);
}

// ---- Booking wizard (customers online; staff for phone / walk-in / admin bookings)
export function BookingWizard({ slug, mode = 'customer', onDone, defaultBranch }) {
  const { me } = useAuth(); const toast = useToast();
  const salon = useLoad(() => api('/public/salon', { tenant: slug, auth: false }), [slug]);
  const DK = `gs_draft_${mode}_${slug}`;
  const [st, setSt] = useState(() => { try { return mode === 'staff' ? {} : JSON.parse(sessionStorage.getItem(DK) || 'null') || {}; } catch { return {}; } });
  const set = (p) => setSt((s) => { const n = { ...s, ...p }; try { sessionStorage.setItem(DK, JSON.stringify(n)); } catch { /* ignore */ } return n; });
  const [step, setStep] = useState(st.branch_id ? (st.service_ids?.length ? 3 : 2) : 1);
  const [slots, setSlots] = useState(null); const [busy, setBusy] = useState(false);
  const [booked, setBooked] = useState(null); const [cust, setCust] = useState({ full_name: '', phone: '' }); const [source, setSource] = useState('phone');
  const date = st.date || addDays(todayStr(), mode === 'staff' ? 0 : 1);
  useEffect(() => { if (defaultBranch && !st.branch_id) { set({ branch_id: defaultBranch }); setStep(2); } }, [defaultBranch]); // eslint-disable-line
  // A salon with a single branch skips the branch step
  useEffect(() => {
    const bs = salon.data?.branches; if (!bs) return;
    const allowedIds = mode === 'staff' && me && !me.is_owner ? bs.filter((b) => (me.my_branches || []).some((x) => x.id === b.id)) : bs;
    if (allowedIds.length === 1 && st.branch_id !== allowedIds[0].id) { set({ branch_id: allowedIds[0].id }); if (step === 1) setStep(2); }
    else if (st.branch_id && !bs.some((b) => b.id === st.branch_id)) { set({ branch_id: null, service_ids: [], start: null }); setStep(1); }
  }, [salon.data]); // eslint-disable-line
  useEffect(() => {
    if (step !== 3 || !st.branch_id || !st.service_ids?.length) return;
    setSlots(null);
    api('/public/availability' + qs({ branch_id: st.branch_id, service_ids: st.service_ids.join(','), date, professional_id: st.professional_id }), { tenant: slug, auth: false }).then(setSlots).catch((e) => setSlots({ error: e.message, slots: [], professionals: [] }));
  }, [step, st.branch_id, JSON.stringify(st.service_ids), date, st.professional_id]); // eslint-disable-line

  return (<Load s={salon}>{(d) => {
    const allowed = mode === 'staff' && me && !me.is_owner ? d.branches.filter((b) => (me.my_branches || []).some((x) => x.id === b.id)) : d.branches;
    const branch = d.branches.find((b) => b.id === st.branch_id);
    const svcs = d.services.filter((s) => s.branches?.some((b) => b.branch_id === st.branch_id));
    const chosen = svcs.filter((s) => st.service_ids?.includes(s.id));
    const priceOf = (s) => s.branches.find((b) => b.branch_id === st.branch_id)?.price ?? s.price_pkr;
    const total = chosen.reduce((a, s) => a + Number(priceOf(s)), 0);
    const minutes = chosen.reduce((a, s) => a + s.duration_min, 0);
    const labels = ['Branch', 'Services', 'Time', 'Confirm'];
    const confirm = async () => {
      if (mode === 'customer' && !me) { go('/login?redirect=' + encodeURIComponent(`/s/${slug}/book`)); return; }
      setBusy(true);
      try {
        const body = { branch_id: st.branch_id, service_ids: st.service_ids, start: st.start, professional_id: st.professional_id || null };
        if (mode === 'staff') { body.source = source; body.customer = cust; if (st.customer_id) { body.customer_id = st.customer_id; delete body.customer; } }
        const b = await api('/bookings', { method: 'POST', body, tenant: slug });
        sessionStorage.removeItem(DK); setBooked(b); setStep(5);
      } catch (e) { toast(e.message, true); if (e.body?.code === 'SLOT_TAKEN') setStep(3); } finally { setBusy(false); }
    };
    if (step === 5 && booked) return <Done b={booked} slug={slug} mode={mode} onDone={onDone} />;
    return (<div>
      <div className="steps" role="list">{labels.map((l, i) => <div key={l} role="listitem" className={'step' + (step === i + 1 ? ' on' : step > i + 1 ? ' done' : '')}><span>{l}</span></div>)}</div>
      {step === 1 && <div className="grid g2">{allowed.map((b) => (
        <div key={b.id} className="card" style={{ cursor: 'pointer', borderColor: st.branch_id === b.id ? 'var(--brass)' : undefined }} onClick={() => { set({ branch_id: b.id, service_ids: [], start: null, professional_id: null }); setStep(2); }}>
          <h3>{b.name}</h3><div className="small muted">{b.address}</div><div className="small mt8">{b.policy?.advance_required ? `${b.policy.advance_percent}% advance to confirm` : 'No advance payment'}</div></div>))}</div>}
      {step === 2 && <div>
        <div className="grid g2">{svcs.map((s) => { const on = st.service_ids?.includes(s.id); return (
          <div key={s.id} className={'svc' + (on ? ' on' : '')} onClick={() => set({ service_ids: on ? st.service_ids.filter((x) => x !== s.id) : [...(st.service_ids || []), s.id], start: null, professional_id: null })}>
            <div><b>{s.name}</b><div className="small muted">{s.category} · {s.duration_min} min</div></div><b>{pkr(priceOf(s))}</b></div>); })}</div>
        <div className="row between mt"><button className="btn ghost" onClick={() => setStep(1)}>Back</button><div className="row"><span className="muted">{chosen.length} selected · {minutes} min · <b>{pkr(total)}</b></span><button className="btn brass" disabled={!chosen.length} onClick={() => setStep(3)}>Choose time</button></div></div></div>}
      {step === 3 && <div>
        <div className="grid g2">
          <Field label="Date"><input type="date" min={todayStr()} value={date} onChange={(e) => set({ date: e.target.value, start: null })} /></Field>
          <Field label="Professional"><select value={st.professional_id || ''} onChange={(e) => set({ professional_id: e.target.value || null, start: null })}><option value="">Any available (auto-assign)</option>{slots?.professionals?.map((p) => <option key={p.id} value={p.id}>{p.full_name} · {p.designation}</option>)}</select></Field></div>
        {!slots ? <div className="spin">Checking free times…</div> : slots.error ? <div className="card" style={{ color: 'var(--bad)' }}>{slots.error}</div> : slots.slots.length === 0 ? <div className="card muted">No free slots{slots.closed ? ` (${slots.closed.replace('_', ' ')})` : ''} on this day. Try another date or professional.</div> :
          <div className="slots">{slots.slots.map((s) => <button key={s.start} className={'slot' + (st.start === s.start ? ' on' : '')} onClick={() => set({ start: s.start, pros: s.professional_ids })}>{s.time}</button>)}</div>}
        <div className="row between mt"><button className="btn ghost" onClick={() => setStep(2)}>Back</button><button className="btn brass" disabled={!st.start} onClick={() => setStep(4)}>Review</button></div></div>}
      {step === 4 && <div className="card">
        <h3>{branch?.name}</h3><div className="muted small">{fmtDate(st.start, { weekday: 'long', day: 'numeric', month: 'long' })} at {new Date(st.start).toLocaleTimeString('en-GB', { timeZone: 'Asia/Karachi', hour: '2-digit', minute: '2-digit' })}</div>
        {chosen.map((s) => <div key={s.id} className="row between mt8"><span>{s.name}</span><span>{pkr(priceOf(s))}</span></div>)}
        <div className="row between mt8"><b>Total</b><b>{pkr(total)}</b></div>
        {mode === 'customer' && branch?.policy?.advance_required && <div className="small mt8"><Badge s="warn">Advance {branch.policy.advance_percent}% = {pkr(total * branch.policy.advance_percent / 100)}</Badge> Pay within {branch.policy.slot_hold_min} minutes to keep your slot.</div>}
        {mode === 'staff' && <div className="mt"><div className="form2"><Field label="Customer name" error={cust.full_name && cust.full_name.trim().length < 2 ? 'Enter the customer’s name.' : ''}><input value={cust.full_name} onChange={(e) => setCust({ ...cust, full_name: e.target.value })} /></Field><Field label="Phone" error={cust.phone && cust.phone.replace(/\D/g, '').length < 7 ? 'Enter a valid phone number.' : ''}><input type="tel" value={cust.phone} onChange={(e) => setCust({ ...cust, phone: e.target.value })} placeholder="0300 1234567" /></Field></div>
          <Field label="Booking type"><select value={source} onChange={(e) => setSource(e.target.value)}><option value="phone">Phone booking</option><option value="walk_in">Walk-in (check in now)</option><option value="admin">Admin booking</option></select></Field></div>}
        <div className="row between mt"><button className="btn ghost" onClick={() => setStep(3)}>Back</button><button className="btn brass" disabled={busy || (mode === 'staff' && !st.customer_id && (cust.full_name.trim().length < 2 || cust.phone.replace(/\D/g, '').length < 7))} onClick={confirm}>{mode === 'customer' && !me ? 'Log in to book' : busy ? 'Booking…' : 'Confirm booking'}</button></div></div>}
    </div>);
  }}</Load>);
}
function Done({ b, slug, mode, onDone }) {
  const [left, setLeft] = useState(b.hold_expires_at ? Math.max(0, Math.round((new Date(b.hold_expires_at) - Date.now()) / 1000)) : 0);
  const [paid, setPaid] = useState(b.status !== 'pending_payment'); const [msg, setMsg] = useState(''); const toast = useToast();
  useEffect(() => { if (paid || !left) return; const t = setInterval(() => setLeft((x) => Math.max(0, x - 1)), 1000); return () => clearInterval(t); }, [paid, left]);
  const pay = async (outcome) => { try { await api(`/bookings/${b.id}/pay-advance`, { method: 'POST', body: { outcome }, tenant: slug }); setPaid(true); toast('Payment received. Booking confirmed.'); } catch (e) { setMsg(e.message); } };
  return (<div className="card" style={{ textAlign: 'center', padding: 32 }}>
    <div style={{ width: 56, height: 56, borderRadius: '50%', background: paid ? 'var(--ok-l)' : 'var(--warn-l)', color: paid ? 'var(--ok)' : 'var(--warn)', display: 'grid', placeItems: 'center', margin: '0 auto 12px' }}><Icon n={paid ? 'check' : 'clock'} size={28} /></div><h2 style={{ fontSize: 22 }}>{paid ? 'Booking confirmed' : 'Almost there'}</h2>
    {!paid && <><p className="muted">Pay the advance of <b>{pkr(b.advance_due_pkr)}</b> to confirm. Slot held for {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}.</p>
      {msg && <div className="small mb" style={{ color: 'var(--bad)' }}>{msg}</div>}
      <div className="row wrap" style={{ justifyContent: 'center' }}><button className="btn brass" disabled={!left} onClick={() => pay('success')}>Pay with card (demo gateway)</button><button className="btn ghost" onClick={() => pay('fail')}>Simulate failed payment</button></div></>}
    {paid && <p className="muted">{mode === 'staff' ? 'The booking is on the calendar.' : 'We have sent you an in-app confirmation. See you soon!'}</p>}
    <div className="row mt" style={{ justifyContent: 'center' }}><button className="btn" onClick={() => (onDone ? onDone() : go('/app/bookings'))}>{mode === 'staff' ? 'Back to bookings' : 'View my bookings'}</button></div></div>);
}

export function BookingPage({ slug }) {
  return (<div className="pub"><PublicNav /><h1 className="mb">Book an appointment</h1><BookingWizard slug={slug} mode="customer" /></div>);
}
