import React, { useEffect, useState } from 'react';
import { api } from './api.js';
import { Tabs, rs, useAct } from './ui.jsx';

export default function Platform({ session }) {
  const opts = { token: session.token };
  const [tab, setTab] = useState('stats'); const [stats, setStats] = useState(null); const [salons, setSalons] = useState([]); const [plans, setPlans] = useState([]); const a = useAct();
  const load = () => a.run(async () => { setStats(await api('/api/admin/stats', opts)); setSalons((await api('/api/admin/salons', opts)).salons); setPlans((await api('/api/admin/plans', opts)).plans); });
  useEffect(() => { load(); }, []); // eslint-disable-line
  return (<><Tabs tabs={[['stats', 'Dashboard'], ['salons', 'Salons'], ['add', 'Add salon']]} value={tab} onChange={setTab} />{a.node}
    {tab === 'stats' && stats && <Stats s={stats} />}
    {tab === 'salons' && <Salons list={salons} opts={opts} reload={load} />}
    {tab === 'add' && <AddSalon plans={plans} opts={opts} done={() => { load(); setTab('salons'); }} />}</>);
}

function Stats({ s }) {
  const t = s.totals;
  const tiles = [['Active salons', t.active_salons], ['Branches', t.branches], ['Staff', t.staff], ['Customers', t.customers], ['Bookings', t.bookings], ['Booking revenue', rs(t.revenue)], ['Subscription MRR', rs(t.subscription_mrr)], ['Pending / Suspended', `${t.pending_salons} / ${t.suspended_salons}`]];
  return (<>
    <div className="tiles">{tiles.map(([l, v]) => <div className="tile" key={l}><small>{l}</small><b>{v}</b></div>)}</div>
    <div className="card"><h2>Per salon</h2><ul className="plain">{s.salons.map((x) => <li className="row" key={x.tenant_id}><span><b>{x.salon_name}</b> <small>{x.plan} | {x.status}</small></span><span>{x.bookings} bookings | {rs(x.revenue)}</span></li>)}</ul></div>
    <div className="card"><h2>Bookings by status</h2><ul className="plain">{s.bookings_by_status.map((x) => <li className="row" key={x.status}><span>{x.status}</span><b>{x.n}</b></li>)}</ul></div></>);
}

function Salons({ list, opts, reload }) {
  const a = useAct();
  const call = (id, verb, method = 'POST', confirmText) => { if (confirmText && !confirm(confirmText)) return; a.run(async () => { await api(`/api/admin/salons/${id}${verb}`, { method, ...opts }); reload(); }); };
  return (<div className="card"><h2>Salons</h2>{a.node}<ul className="plain">{list.map((s) => (
    <li className="row" key={s.tenant_id}><span><b>{s.salon_name}</b> <small>/{s.slug} | {s.plan} | {s.status}</small><br /><small>{s.branches} branches, {s.barbers} barbers, {s.receptionists} reception, {s.customers} customers, {s.bookings} bookings<br />Owner: {s.owner_name} ({s.owner_email})</small></span>
      <span className="acts">
        {s.status === 'Pending' && <button className="link" onClick={() => call(s.tenant_id, '/approve')}>Approve</button>}
        {s.status === 'Active' && <button className="link" onClick={() => call(s.tenant_id, '/suspend')}>Suspend</button>}
        {s.status === 'Suspended' && <button className="link" onClick={() => call(s.tenant_id, '/reactivate')}>Reactivate</button>}
        <button className="link danger" onClick={() => call(s.tenant_id, '', 'DELETE', `Remove ${s.salon_name}? Its login and booking pages stop working.`)}>Remove</button></span></li>))}</ul></div>);
}

function AddSalon({ plans, opts, done }) {
  const [f, setF] = useState({ salon_name: '', slug: '', plan_id: '', name: '', email: '', phone: '', password: '@12345678' }); const a = useAct();
  const go = (e) => { e.preventDefault(); a.run(async () => { await api('/api/admin/salons', { method: 'POST', ...opts, body: { salon_name: f.salon_name, slug: f.slug, ...(f.plan_id ? { plan_id: Number(f.plan_id) } : {}), owner: { name: f.name, email: f.email, phone: f.phone, password: f.password } } }); done(); }); };
  const u = (k) => (e) => setF({ ...f, [k]: e.target.value });
  return (<form className="card" onSubmit={go}><h2>Add a salon</h2>
    <input required placeholder="Salon name" value={f.salon_name} onChange={u('salon_name')} />
    <input required placeholder="Address code (e.g. fresh-cuts)" value={f.slug} onChange={u('slug')} />
    <select value={f.plan_id} onChange={u('plan_id')}><option value="">Plan: Free</option>{plans.map((p) => <option key={p.plan_id} value={p.plan_id}>{p.name} ({rs(p.monthly_price)}/mo)</option>)}</select>
    <h3>Owner login</h3>
    <input required placeholder="Owner name" value={f.name} onChange={u('name')} /><input required type="email" placeholder="Owner email" value={f.email} onChange={u('email')} />
    <input required placeholder="Phone" value={f.phone} onChange={u('phone')} /><input required placeholder="Password (min 8)" value={f.password} onChange={u('password')} />
    {a.node}<button className="primary" disabled={a.busy}>Create salon</button></form>);
}
