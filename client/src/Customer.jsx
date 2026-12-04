import React, { useEffect, useState } from 'react';
import { api } from './api.js';
import { Tabs, today, rs, DAYS, useAct } from './ui.jsx';
import { Deals } from './Packages.jsx';
import { Reschedule, Rate } from './Extras.jsx';

export default function Customer({ slug, salon, session }) {
  const [tab, setTab] = useState('book');
  return (<><Tabs tabs={[['book', 'Book'], ['deals', 'Packages & deals'], ['mine', 'My bookings']]} value={tab} onChange={setTab} />
    {tab === 'book' && <Book slug={slug} salon={salon} session={session} onDone={() => setTab('mine')} />}
    {tab === 'deals' && <Deals slug={slug} salon={salon} session={session} />}
    {tab === 'mine' && <Mine slug={slug} session={session} />}</>);
}

function Book({ slug, salon, session, onDone }) {
  const branches = salon.branches || [];
  const [branch, setBranch] = useState(branches.length === 1 ? branches[0].id : '');
  const [picked, setPicked] = useState([]); const [date, setDate] = useState(today());
  const [slots, setSlots] = useState(null); const [time, setTime] = useState(''); const [barber, setBarber] = useState('auto');
  const [conflict, setConflict] = useState(null); const [code, setCode] = useState(''); const [quote, setQuote] = useState(null); const a = useAct();
  const opts = { token: session.token, tenant: slug };

  useEffect(() => {
    setSlots(null); setTime(''); a.clear();
    if (!picked.length || !branch) return;
    api(`/api/availability?date=${date}&branch_id=${branch}&service_ids=${picked.join(',')}&barber_id=${barber}`, opts).then(setSlots).catch((e) => a.run(async () => { throw e; }));
  }, [picked, date, barber, branch]); // eslint-disable-line
  useEffect(() => { setBarber('auto'); }, [branch]);
  useEffect(() => { setQuote(null); if (!picked.length) return; api('/api/bookings/quote', { method: 'POST', ...opts, body: { service_ids: picked, offer_code: code || undefined } }).then(setQuote).catch((e) => setQuote({ error: e.message })); }, [picked, code]); // eslint-disable-line

  const barbers = slots ? [...new Map(slots.slots.flatMap((s) => s.barbers).map((b) => [b.id, b])).values()] : [];
  const submit = () => a.run(async () => {
    setConflict(null);
    try {
      const r = await api('/api/bookings', { method: 'POST', ...opts, body: { service_ids: picked, branch_id: Number(branch), date, time, barber_id: barber === 'auto' ? 'auto' : Number(barber), offer_code: code || undefined } });
      if (r.booking.status === 'Pending Payment') await api(`/api/bookings/${r.booking.id}/pay-advance`, { method: 'POST', ...opts, body: {} });
      onDone();
    } catch (e) { if (e.status === 409) setConflict(e.data); throw e; }
  });
  const hours = (salon.hours || []).filter((h) => String(h.branch_id) === String(branch));

  return (
    <div className="card">
      <h2>Book a slot</h2>
      {branches.length > 1 && (
        <label>Branch<select value={branch} onChange={(e) => setBranch(e.target.value)}><option value="">Choose a branch</option>{branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
      )}
      {branch && hours.length > 0 && <small className="muted">Hours: {hours.map((h) => `${DAYS[h.weekday]} ${h.is_closed ? 'closed' : `${h.open_time}-${h.close_time}`}`).join(' | ')}</small>}
      <div className="chips">{salon.services.map((s) => (
        <button key={s.id} type="button" className={picked.includes(s.id) ? 'chip on' : 'chip'} onClick={() => setPicked((p) => (p.includes(s.id) ? p.filter((x) => x !== s.id) : [...p, s.id]))}>{s.name} - {rs(s.price)}</button>))}</div>
      {picked.length > 0 && <label>Offer code (optional)<input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="e.g. WELCOME200" /></label>}
      {quote && !quote.error && <div className="quote">
        {quote.lines.map((l) => <div className="row2" key={l.service_id}><span>{l.name}</span><span>{l.covered ? <b>covered by package</b> : rs(l.price)}</span></div>)}
        {quote.discount > 0 && <div className="row2"><span>{quote.kind === 'membership' ? `${quote.membership.tier} package` : `Deal: ${quote.offer.title}`}</span><span>- {rs(quote.discount)}</span></div>}
        <div className="row2"><b>Total</b><b>{rs(quote.total)}</b></div>{quote.note && <small className="muted">{quote.note}</small>}</div>}
      {quote?.error && <p className="err">{quote.error}</p>}
      <label>Date<input type="date" min={today()} value={date} onChange={(e) => setDate(e.target.value)} /></label>
      {slots && (<>
        <label>Barber<select value={barber} onChange={(e) => setBarber(e.target.value)}><option value="auto">Any available barber</option>{barbers.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
        {slots.slots.length === 0 ? <p className="muted">No free time on this day{slots.closed_reason ? ` (${slots.closed_reason.toLowerCase().replace('_', ' ')})` : ''}.</p>
          : <div className="chips">{slots.slots.map((s) => <button key={s.time} type="button" className={time === s.time ? 'chip on' : 'chip'} onClick={() => setTime(s.time)}>{s.time}</button>)}</div>}
      </>)}
      {a.node}
      {conflict?.alternative_times?.length > 0 && <p className="muted">Free times: {conflict.alternative_times.join(', ')}</p>}
      <button className="primary" disabled={a.busy || !picked.length || !time || !branch} onClick={submit}>Confirm booking</button>
    </div>
  );
}

function Mine({ slug, session }) {
  const [rows, setRows] = useState(null); const [rated, setRated] = useState([]); const [open, setOpen] = useState(null); const a = useAct();
  const opts = { token: session.token, tenant: slug };
  const refresh = () => { setOpen(null); api('/api/bookings', opts).then((r) => setRows(r.bookings)).catch((e) => a.run(async () => { throw e; })); api('/api/feedback/mine', opts).then((r) => setRated(r.rated)).catch(() => {}); };
  useEffect(() => { refresh(); }, []); // eslint-disable-line
  const cancel = (id) => a.run(async () => { await api(`/api/bookings/${id}/cancel`, { method: 'POST', ...opts }); refresh(); });
  return (
    <div className="card"><h2>My bookings</h2>{a.node}
      {rows && !rows.length && <p className="muted">No bookings yet.</p>}
      <ul className="plain">{(rows || []).map((b) => (
        <li key={b.id}><div className="row"><span>{b.date} {b.start} with {b.barber.name}<br /><small>{b.branch?.name} | {b.services.map((s) => s.name).join(', ')} | {b.status} | {rs(b.total_amount)}{b.balance ? ` (balance ${rs(b.balance)})` : ''}</small></span>
          <span className="acts">
            {['Pending Payment', 'Confirmed'].includes(b.status) && <button className="link" onClick={() => setOpen(open === `m${b.id}` ? null : `m${b.id}`)}>Change time</button>}
            {['Pending Payment', 'Confirmed'].includes(b.status) && <button className="link" onClick={() => cancel(b.id)}>Cancel</button>}
            {b.status === 'Completed' && !rated.includes(b.id) && <button className="link" onClick={() => setOpen(open === `r${b.id}` ? null : `r${b.id}`)}>Rate visit</button>}
            {b.status === 'Completed' && rated.includes(b.id) && <small className="muted">Rated</small>}</span></div>
          {open === `m${b.id}` && <Reschedule b={b} opts={opts} done={refresh} />}{open === `r${b.id}` && <Rate b={b} opts={opts} done={refresh} />}</li>))}</ul>
    </div>
  );
}
