import React, { useEffect, useState } from 'react';
import { api } from './api.js';
import { rs, useAct } from './ui.jsx';

const visitsText = (p) => (p.visits_included == null ? 'unlimited visits' : `${p.visits_included} visits`);

// Customer: my package, deals, buy a package, build a custom one
export function Deals({ slug, session, salon }) {
  const opts = { token: session.token, tenant: slug };
  const [mine, setMine] = useState(null); const [plans, setPlans] = useState([]); const [offers, setOffers] = useState([]); const [bundle, setBundle] = useState({});
  const [cycle, setCycle] = useState('monthly'); const a = useAct();
  const load = () => { api('/api/memberships/mine', opts).then((r) => setMine(r.membership)).catch(() => setMine(null)); api('/api/memberships/plans', opts).then((r) => { setPlans(r.plans); setBundle(r.bundle_discount); }).catch(() => {}); api('/api/offers', opts).then((r) => setOffers(r.offers)).catch(() => {}); };
  useEffect(() => { load(); }, []); // eslint-disable-line
  const buy = (p) => { if (confirm(`Buy ${p.tier} (${cycle}) for ${rs(p.price)}?`)) a.run(async () => { await api('/api/memberships/buy', { method: 'POST', ...opts, body: { plan_id: p.id } }); load(); }, 'Package activated.'); };
  return (<>
    {mine && <div className="card ok-card"><h2>My package: {mine.tier}</h2>
      <p>Valid until <b>{mine.valid_until}</b> ({mine.days_left} days left){mine.visits_left != null && <> | visits left <b>{mine.visits_left}</b></>}{mine.discount_percent ? ` | ${mine.discount_percent}% off other services` : ''}</p>
      {mine.items.length > 0 && <small>{mine.items.map((i) => `${i.name} x${i.quantity}`).join(', ')}</small>}
      {mine.renew_soon && <p className="warn-text">Your package ends soon. Renew it after it expires to keep your benefits.</p>}</div>}
    {offers.length > 0 && <div className="card"><h2>Deals</h2><ul className="plain">{offers.map((o) => <li className="row" key={o.id}><span><b>{o.title}</b><br /><small>{o.description} {o.code ? `| Code ${o.code}` : '| applied automatically'} | until {o.valid_to}</small></span><b>{o.discount_type === 'percent' ? `${o.value}% off` : `${rs(o.value)} off`}</b></li>)}</ul></div>}
    {plans.length > 0 && !mine && <div className="card"><h2>Packages</h2>
      <div className="chips">{['monthly', 'yearly'].map((c) => <button key={c} className={cycle === c ? 'chip on' : 'chip'} onClick={() => setCycle(c)}>{c}</button>)}</div>
      <ul className="plain">{plans.filter((p) => p.billing_cycle === cycle && p.is_active).map((p) => <li className="row" key={p.id}><span><b>{p.tier}</b> {rs(p.price)}<br /><small>{visitsText(p)} | {p.discount_percent}% off other services{p.no_advance ? ' | no advance payment' : ''}{p.includes_premium ? ' | premium services included' : ''}</small></span><button className="link" onClick={() => buy(p)}>Buy</button></li>)}</ul>{a.node}</div>}
    {plans.length > 0 && !mine && <Custom opts={opts} salon={salon} bundle={bundle} done={load} />}
    {!plans.length && !offers.length && !mine && <div className="card muted">This salon has no packages or deals right now.</div>}
  </>);
}

function Custom({ opts, salon, bundle, done }) {
  const [qty, setQty] = useState({}); const [months, setMonths] = useState(3); const [quote, setQuote] = useState(null); const a = useAct();
  const items = Object.entries(qty).filter(([, n]) => n > 0).map(([id, n]) => ({ service_id: Number(id), quantity: n }));
  useEffect(() => { setQuote(null); if (items.length) api('/api/memberships/custom/quote', { method: 'POST', ...opts, body: { items, months } }).then(setQuote).catch(() => {}); }, [JSON.stringify(qty), months]); // eslint-disable-line
  return (<div className="card"><h2>Build your own package</h2><small className="muted">Choose how many times a month you want each service.</small>
    {salon.services.map((s) => <div className="inline" key={s.id}><span>{s.name} <small>{rs(s.price)}</small></span><input type="number" min="0" max="31" value={qty[s.id] || 0} onChange={(e) => setQty({ ...qty, [s.id]: Number(e.target.value) })} /></div>)}
    <div className="chips">{Object.keys(bundle).map((m) => <button key={m} className={months === Number(m) ? 'chip on' : 'chip'} onClick={() => setMonths(Number(m))}>{m} month{m > 1 ? 's' : ''} ({bundle[m]}% off)</button>)}</div>
    {quote && <p>{rs(quote.per_month)} per month x {quote.months} = {rs(quote.gross)}, less {quote.bundle_discount_percent}% = <b>{rs(quote.price)}</b></p>}{a.node}
    <button className="primary" disabled={!quote || a.busy} onClick={() => a.run(async () => { await api('/api/memberships/buy', { method: 'POST', ...opts, body: { custom: { items, months } } }); done(); }, 'Custom package activated.')}>Buy custom package</button></div>);
}

// Owner: tiers, deals, members. Receptionist: sell and see members.
export function PackagesAdmin({ slug, session, owner }) {
  const opts = { token: session.token, tenant: slug };
  return (<>{owner && <Plans opts={opts} />}{owner && <OffersAdmin opts={opts} />}<Sell opts={opts} /><Members opts={opts} /></>);
}

function Plans({ opts }) {
  const [plans, setPlans] = useState([]); const a = useAct();
  const load = () => api('/api/memberships/plans', opts).then((r) => setPlans(r.plans)).catch(() => {});
  useEffect(() => { load(); }, []); // eslint-disable-line
  const patch = (id, body) => a.run(async () => { await api(`/api/memberships/plans/${id}`, { method: 'PATCH', ...opts, body }); load(); }, 'Saved.');
  if (!plans.length) return <div className="card muted">Membership packages are not part of this salon's plan.</div>;
  return (<div className="card"><h2>Package tiers</h2>{a.node}
    {plans.map((p) => <div className="inline" key={p.id}><span style={{ flex: '0 0 130px' }}><b>{p.tier}</b> <small>{p.billing_cycle}</small></span>
      <Num label="Rs" v={p.price} on={(v) => patch(p.id, { price: v })} /><Num label="visits" v={p.visits_included ?? ''} on={(v) => patch(p.id, { visits_included: v || null })} /><Num label="% off" v={p.discount_percent} on={(v) => patch(p.id, { discount_percent: v })} />
      <button className="link" onClick={() => patch(p.id, { is_active: !p.is_active })}>{p.is_active ? 'Hide' : 'Show'}</button></div>)}
  </div>);
}
function Num({ label, v, on }) { const [x, setX] = useState(v); useEffect(() => setX(v), [v]); return <label className="chk" style={{ flex: '1 1 90px' }}><input type="number" min="0" value={x} onChange={(e) => setX(e.target.value)} onBlur={() => String(x) !== String(v) && on(x === '' ? null : Number(x))} /><small>{label}</small></label>; }

function OffersAdmin({ opts }) {
  const blank = { title: '', description: '', code: '', discount_type: 'percent', value: 10, min_amount: 0, valid_from: new Date().toLocaleDateString('en-CA'), valid_to: new Date(Date.now() + 30 * 864e5).toLocaleDateString('en-CA') };
  const [f, setF] = useState(blank); const [list, setList] = useState([]); const a = useAct();
  const load = () => api('/api/offers', opts).then((r) => setList(r.offers));
  useEffect(() => { load(); }, []); // eslint-disable-line
  const u = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const add = (e) => { e.preventDefault(); a.run(async () => { await api('/api/offers', { method: 'POST', ...opts, body: { ...f, code: f.code || undefined, value: Number(f.value), min_amount: Number(f.min_amount) } }); setF(blank); load(); }, 'Deal created.'); };
  const tog = (o) => a.run(async () => { await api(`/api/offers/${o.id}/${o.is_active ? 'stop' : 'resume'}`, { method: 'POST', ...opts }); load(); });
  return (<><form className="card" onSubmit={add}><h2>New deal</h2>
    <input required placeholder="Title (e.g. Eid special)" value={f.title} onChange={u('title')} /><input placeholder="Description" value={f.description} onChange={u('description')} />
    <div className="inline"><select value={f.discount_type} onChange={u('discount_type')}><option value="percent">% off</option><option value="flat">Rs off</option></select><input type="number" min="1" value={f.value} onChange={u('value')} /><input placeholder="Code (optional)" value={f.code} onChange={u('code')} /></div>
    <div className="inline"><input type="number" min="0" placeholder="Minimum amount" value={f.min_amount} onChange={u('min_amount')} /><input type="date" value={f.valid_from} onChange={u('valid_from')} /><input type="date" value={f.valid_to} onChange={u('valid_to')} /></div>
    <small className="muted">No code means the deal applies automatically. A package and a deal never add up; the customer gets the cheaper of the two.</small>{a.node}<button className="primary">Create deal</button></form>
    <div className="card"><h2>Deals</h2>{!list.length && <p className="muted">None yet.</p>}<ul className="plain">{list.map((o) => <li className="row" key={o.id}><span><b>{o.title}</b> <small>{o.is_active ? '' : '(stopped)'}</small><br /><small>{o.discount_type === 'percent' ? `${o.value}%` : rs(o.value)} off | {o.code ? `code ${o.code}` : 'automatic'} | {o.valid_from} to {o.valid_to}</small></span><button className="link" onClick={() => tog(o)}>{o.is_active ? 'Stop' : 'Resume'}</button></li>)}</ul></div></>);
}

function Sell({ opts }) {
  const [q, setQ] = useState(''); const [found, setFound] = useState([]); const [plans, setPlans] = useState([]); const [pick, setPick] = useState(null); const [plan, setPlan] = useState(''); const a = useAct();
  useEffect(() => { api('/api/memberships/plans', opts).then((r) => setPlans(r.plans.filter((p) => p.is_active))).catch(() => {}); }, []); // eslint-disable-line
  useEffect(() => { if (q.length >= 2) api(`/api/customers?q=${encodeURIComponent(q)}`, opts).then((r) => setFound(r.customers)); else setFound([]); }, [q]); // eslint-disable-line
  if (!plans.length) return null;
  return (<div className="card"><h2>Sell a package</h2>
    <input placeholder="Find customer by name or phone" value={q} onChange={(e) => { setQ(e.target.value); setPick(null); }} />
    <div className="chips">{found.map((c) => <button key={c.id} className={pick?.id === c.id ? 'chip on' : 'chip'} onClick={() => setPick(c)}>{c.name} {c.phone}</button>)}</div>
    <select value={plan} onChange={(e) => setPlan(e.target.value)}><option value="">Choose package</option>{plans.map((p) => <option key={p.id} value={p.id}>{p.tier} {p.billing_cycle} - {rs(p.price)}</option>)}</select>{a.node}
    <button className="primary" disabled={!pick || !plan || a.busy} onClick={() => a.run(async () => { await api('/api/memberships/buy', { method: 'POST', ...opts, body: { plan_id: Number(plan), customer_id: pick.id, method: 'cash' } }); setPick(null); setQ(''); }, 'Package sold (cash).')}>Sell for cash</button></div>);
}

function Members({ opts }) {
  const [rows, setRows] = useState([]);
  useEffect(() => { api('/api/memberships', opts).then((r) => setRows(r.members)).catch(() => {}); }, []); // eslint-disable-line
  if (!rows.length) return null;
  return (<div className="card"><h2>Members</h2><ul className="plain">{rows.map((m) => <li className="row" key={m.membership_id}><span><b>{m.name}</b> <small>{m.phone}</small><br /><small>{m.tier} | until {m.valid_until} | used {m.visits_used}{m.visits_left != null ? `, left ${m.visits_left}` : ''}</small></span><b>{rs(m.price_paid)}</b></li>)}</ul></div>);
}
