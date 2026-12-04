import React, { useEffect, useState } from 'react';
import { api } from './api.js';
import { Tabs, rs, DAYS, useAct } from './ui.jsx';
import { DayDesk } from './Staff.jsx';
import { PackagesAdmin } from './Packages.jsx';
import { ScheduleEditor, FeedbackList, Holidays } from './Extras.jsx';

export default function Owner({ slug, session, salon, reloadSalon }) {
  const [tab, setTab] = useState('bookings');
  return (<><Tabs tabs={[['bookings', 'Bookings'], ['staff', 'Staff'], ['branches', 'Branches'], ['services', 'Services'], ['packages', 'Packages & deals'], ['feedback', 'Feedback'], ['hours', 'Hours']]} value={tab} onChange={setTab} />
    {tab === 'bookings' && <DayDesk slug={slug} session={session} salon={salon} owner />}
    {tab === 'staff' && <StaffTab slug={slug} session={session} salon={salon} />}
    {tab === 'branches' && <Branches slug={slug} session={session} reload={reloadSalon} />}
    {tab === 'services' && <Services slug={slug} session={session} reload={reloadSalon} />}
    {tab === 'packages' && <PackagesAdmin slug={slug} session={session} owner />}
    {tab === 'feedback' && <FeedbackList slug={slug} session={session} />}
    {tab === 'hours' && <><Hours slug={slug} session={session} salon={salon} /><Holidays opts={{ token: session.token, tenant: slug }} /></>}</>);
}

function StaffTab({ slug, session, salon }) {
  const opts = { token: session.token, tenant: slug };
  const [sched, setSched] = useState(null); const [list, setList] = useState([]); const [services, setServices] = useState([]); const [branches, setBranches] = useState([]); const a = useAct();
  const [f, setF] = useState({ role: 'Barber', name: '', email: '', phone: '', password: '@12345678', branch_id: '', service_ids: [] });
  const load = () => api('/api/staff', opts).then((r) => setList(r.staff)).catch((e) => a.run(async () => { throw e; }));
  useEffect(() => { load(); api('/api/services', opts).then((r) => setServices(r.services)); api('/api/branches', opts).then((r) => setBranches(r.branches.filter((b) => b.is_active))); }, []); // eslint-disable-line
  const add = (e) => { e.preventDefault(); a.run(async () => {
    const schedule = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, start_time: '10:00', end_time: '20:00' }));
    await api('/api/staff', { method: 'POST', ...opts, body: { ...f, branch_id: f.branch_id ? Number(f.branch_id) : (branches.length === 1 ? branches[0].id : undefined), ...(f.role === 'Barber' ? { schedule, service_ids: f.service_ids.length ? f.service_ids : services.map((s) => s.id) } : {}) } });
    setF({ ...f, name: '', email: '', phone: '' }); load();
  }, 'Added.'); };
  const out = (id) => { if (confirm('Remove this person from the salon?')) a.run(async () => { await api(`/api/staff/${id}/deactivate`, { method: 'POST', ...opts }); load(); }); };
  return (<>
    <form className="card" onSubmit={add}><h2>Add staff</h2>
      <div className="inline"><select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}><option>Barber</option><option>Receptionist</option></select>
        {branches.length > 1 && <select required value={f.branch_id} onChange={(e) => setF({ ...f, branch_id: e.target.value })}><option value="">Branch</option>{branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>}</div>
      <input required placeholder="Full name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
      <input required type="email" placeholder="Email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
      <input required placeholder="Phone" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />
      <input required type="text" placeholder="Password (min 8)" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
      {f.role === 'Barber' && <small className="muted">New barbers get every service and a 10:00-20:00 daily shift; edit later.</small>}
      {a.node}<button className="primary" disabled={a.busy}>Add</button></form>
    <div className="card"><h2>Team</h2>
      <ul className="plain">{list.map((s) => (<li className="row" key={s.id}><span><b>{s.name}</b> <small>{s.role}{s.branch_id ? ` | ${(branches.find((b) => b.id === s.branch_id) || {}).name || ''}` : ''} | {s.status}</small><br /><small>{s.email}</small></span>
        <span className="acts">{s.status === 'Active' && s.role === 'Barber' && <button className="link" onClick={() => setSched(sched === s.id ? null : s.id)}>Schedule</button>}{s.status === 'Active' && <button className="link" onClick={() => out(s.id)}>Remove</button>}</span></li>))}</ul>
      {sched && <ScheduleEditor key={sched} s={list.find((x) => x.id === sched)} opts={opts} done={load} />}</div></>);
}

function Branches({ slug, session, reload }) {
  const opts = { token: session.token, tenant: slug };
  const [list, setList] = useState([]); const [f, setF] = useState({ name: '', address: '', phone: '' }); const a = useAct();
  const load = () => api('/api/branches', opts).then((r) => setList(r.branches));
  useEffect(() => { load(); }, []); // eslint-disable-line
  const add = (e) => { e.preventDefault(); a.run(async () => { await api('/api/branches', { method: 'POST', ...opts, body: f }); setF({ name: '', address: '', phone: '' }); load(); reload(); }, 'Branch added.'); };
  const tog = (b) => a.run(async () => { await api(`/api/branches/${b.id}/${b.is_active ? 'deactivate' : 'reactivate'}`, { method: 'POST', ...opts }); load(); reload(); });
  return (<>
    <form className="card" onSubmit={add}><h2>Add branch</h2>
      <input required placeholder="Branch name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
      <input placeholder="Address" value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} />
      <input placeholder="Phone" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />{a.node}<button className="primary">Add</button></form>
    <div className="card"><h2>Branches</h2><ul className="plain">{list.map((b) => <li className="row" key={b.id}><span><b>{b.name}</b> <small>{b.address}{b.is_active ? '' : ' | inactive'}</small></span><button className="link" onClick={() => tog(b)}>{b.is_active ? 'Deactivate' : 'Reactivate'}</button></li>)}</ul></div></>);
}

function Services({ slug, session, reload }) {
  const opts = { token: session.token, tenant: slug };
  const [list, setList] = useState([]); const [f, setF] = useState({ name: '', duration_min: 30, price: 500, is_standard: false }); const a = useAct();
  const load = () => api('/api/services?all=1', opts).then((r) => setList(r.services));
  useEffect(() => { load(); }, []); // eslint-disable-line
  const add = (e) => { e.preventDefault(); a.run(async () => { await api('/api/services', { method: 'POST', ...opts, body: { ...f, duration_min: Number(f.duration_min), price: Number(f.price) } }); setF({ name: '', duration_min: 30, price: 500, is_standard: false }); load(); reload(); }, 'Service added.'); };
  const del = (id) => a.run(async () => { await api(`/api/services/${id}`, { method: 'DELETE', ...opts }); load(); reload(); });
  return (<>
    <form className="card" onSubmit={add}><h2>Add service</h2>
      <input required placeholder="Name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
      <div className="inline"><input type="number" min="5" value={f.duration_min} onChange={(e) => setF({ ...f, duration_min: e.target.value })} /><input type="number" min="0" value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} /></div><label className="chk" style={{ flex: 'none' }}><input type="checkbox" checked={f.is_standard} onChange={(e) => setF({ ...f, is_standard: e.target.checked })} />Standard service (covered by package visits)</label>{a.node}<button className="primary">Add</button></form>
    <div className="card"><h2>Services</h2><ul className="plain">{list.map((s) => <li className="row" key={s.id}><span>{s.name} <small>{s.duration_min} min{s.is_active ? '' : ' | off'}</small></span><span>{rs(s.price)} {s.is_active && <button className="link" onClick={() => del(s.id)}>Remove</button>}</span></li>)}</ul></div></>);
}

function Hours({ slug, session, salon }) {
  const opts = { token: session.token, tenant: slug };
  const [data, setData] = useState(null); const [branch, setBranch] = useState(salon.branches[0]?.id || ''); const a = useAct();
  const load = () => api(`/api/settings${branch ? `?branch_id=${branch}` : ''}`, opts).then(setData).catch((e) => a.run(async () => { throw e; }));
  useEffect(() => { load(); }, [branch]); // eslint-disable-line
  if (!data) return <div className="card">{a.node || 'Loading...'}</div>;
  const set = (i, k, v) => setData({ ...data, hours: data.hours.map((h, j) => (j === i ? { ...h, [k]: v } : h)) });
  const saveH = () => a.run(async () => { await api('/api/settings', { method: 'PUT', ...opts, body: { ...(branch ? { branch_id: Number(branch) } : {}), hours: data.hours.map((h) => ({ weekday: h.weekday, is_closed: h.is_closed, open_time: h.is_closed ? null : h.open_time, close_time: h.is_closed ? null : h.close_time })) } }); load(); }, 'Hours saved.');
  return (<div className="card"><h2>Opening hours</h2>
    {salon.branches.length > 1 && <select value={branch} onChange={(e) => setBranch(e.target.value)}>{salon.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>}
    {data.hours.map((h, i) => (<div className="inline" key={h.weekday}><span className="day">{DAYS[h.weekday]}</span>
      <label className="chk"><input type="checkbox" checked={h.is_closed} onChange={(e) => set(i, 'is_closed', e.target.checked)} />closed</label>
      {!h.is_closed && <><input type="time" value={h.open_time || ''} onChange={(e) => set(i, 'open_time', e.target.value)} /><input type="time" value={h.close_time || ''} onChange={(e) => set(i, 'close_time', e.target.value)} /></>}</div>))}
    {a.node}<button className="primary" disabled={a.busy} onClick={saveH}>Save hours</button></div>);
}
