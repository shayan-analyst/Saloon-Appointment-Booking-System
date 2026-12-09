import { useState } from 'react';
import { api } from '../api';
import { useAuth } from '../App.jsx';
import { Shell } from './Customer.jsx';
import { Load, useLoad, pkr, fmtDT, fmtDate, Badge, Modal, Stat, Bars, PageHead, Field, useToast, Tabs } from '../ui.jsx';

export function AdminApp({ path }) {
  const nav = [['Platform', [['/app/overview', 'Overview'], ['/app/salons', 'Salons (tenants)'], ['/app/plans', 'Plans'], ['/app/audit', 'Platform audit']]]];
  const p = path === '/app' ? '/app/overview' : path;
  const Page = { '/app/overview': Overview, '/app/salons': Salons, '/app/plans': Plans, '/app/audit': Audit }[p] || Overview;
  return <Shell nav={nav} path={p} sub="Super Admin console"><Page /></Shell>;
}
function Overview() {
  const s = useLoad(() => api('/admin/stats', { tenant: null }));
  return (<><PageHead title="Platform overview" sub="All salons on GroomSlots" /><Load s={s}>{(d) => (<>
    <div className="grid g4 mb"><Stat label="Salons" value={d.tenants.total} sub={`${d.tenants.active} active · ${d.tenants.suspended} suspended`} /><Stat label="Monthly recurring revenue" value={pkr(d.mrr_pkr)} /><Stat label="Branches / staff" value={`${d.totals.branches} / ${d.totals.staff}`} /><Stat label="Bookings" value={d.totals.bookings.toLocaleString()} sub={`${d.totals.completed_30d} completed in 30 days`} /></div>
    <div className="grid g2"><div className="card"><h3 className="mb">Bookings per day (all salons)</h3><Bars data={d.bookings_per_day} k="bookings" label={(x) => x.day ? fmtDate(x.day) : ''} /></div>
      <div className="card"><h3 className="mb">Salons by plan</h3>{d.by_plan.map((p) => <div key={p.code} className="row between" style={{ padding: '8px 0', borderBottom: '1px solid var(--line)' }}><span>{p.name}</span><b>{p.tenants}</b></div>)}</div></div></>)}</Load></>);
}
function Salons() {
  const toast = useToast(); const s = useLoad(() => api('/admin/tenants', { tenant: null })); const [open, setOpen] = useState(null); const [add, setAdd] = useState(false);
  const patch = async (id, body) => { try { await api(`/admin/tenants/${id}`, { method: 'PATCH', body, tenant: null }); toast('Updated'); s.reload(); } catch (e) { toast(e.message, true); } };
  return (<><PageHead title="Salons" sub="Tenants, plans and status"><button className="btn brass" onClick={() => setAdd(true)}>Onboard salon</button></PageHead>
    <Load s={s}>{(l) => <div className="card flat tscroll"><table><thead><tr><th>Salon</th><th>Owner</th><th>Plan</th><th>Branches</th><th>Staff</th><th>Customers</th><th>Bookings 30d</th><th>Status</th><th /></tr></thead><tbody>{l.map((t) => <tr key={t.id}><td><b>{t.name}</b><div className="small muted">{t.slug} · {t.city}</div></td><td>{t.owner}<div className="small muted">{t.owner_email}</div></td><td><Badge s="brass">{t.plan}</Badge></td><td>{t.branches}/{t.branch_limit}</td><td>{t.staff}</td><td>{t.customers}</td><td>{t.bookings_30d}</td><td><Badge s={t.status} /></td>
      <td className="right"><button className="btn sm ghost" onClick={() => setOpen(t.id)}>Open</button> {t.status === 'suspended' ? <button className="btn sm brass" onClick={() => patch(t.id, { status: 'active' })}>Reactivate</button> : <button className="btn sm danger" onClick={() => window.confirm(`Suspend ${t.name}? Its users will be blocked.`) && patch(t.id, { status: 'suspended' })}>Suspend</button>}</td></tr>)}</tbody></table></div>}</Load>
    {open && <TenantModal id={open} onClose={() => setOpen(null)} patch={patch} />}{add && <Onboard onClose={() => setAdd(false)} done={() => { setAdd(false); s.reload(); }} />}</>);
}
function TenantModal({ id, onClose, patch }) {
  const s = useLoad(() => api(`/admin/tenants/${id}`, { tenant: null }), [id]);
  return (<Modal title="Salon detail" onClose={onClose} wide><Load s={s}>{(t) => (<><div className="row between"><div><h2>{t.name}</h2><div className="muted small">{t.legal_name} · {t.contact_email}</div></div><Badge s={t.status} /></div>
    <div className="row wrap mt">{['free', 'standard', 'premium'].map((p) => <button key={p} className={'btn sm ' + (t.plan_code === p ? 'brass' : 'ghost')} onClick={() => patch(id, { plan_code: p }).then?.(s.reload)}>{p}</button>)}</div>
    <h3 className="mt mb">Branches</h3>{t.branches.map((b) => <div key={b.id} className="row between small" style={{ padding: '4px 0' }}><span>{b.branch_code} · {b.name}</span><span>{b.staff} staff · <Badge s={b.status} /></span></div>)}
    <h3 className="mt mb">Subscriptions</h3>{t.subscriptions.map((x, i) => <div key={i} className="row between small" style={{ padding: '4px 0' }}><span>{x.plan} · {x.billing_cycle} · {pkr(x.price_snapshot_pkr)}</span><Badge s={x.status} /></div>)}
    <h3 className="mt mb">Recent activity</h3>{t.audit.map((a, i) => <div key={i} className="small" style={{ padding: '3px 0' }}>{fmtDT(a.created_at)} · {a.actor || 'system'} · <b>{a.action}</b></div>)}</>)}</Load></Modal>);
}
function Onboard({ onClose, done }) {
  const toast = useToast(); const [f, setF] = useState({ name: '', slug: '', city: 'Karachi', plan_code: 'free', owner: { full_name: '', email: '', password: '' } });
  const save = async () => { try { await api('/admin/tenants', { method: 'POST', body: f, tenant: null }); toast('Salon onboarded'); done(); } catch (e) { toast(e.message, true); } };
  return (<Modal title="Onboard a salon" onClose={onClose}><div className="form2"><Field label="Salon name"><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value, slug: e.target.value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') })} /></Field><Field label="Address slug"><input value={f.slug} onChange={(e) => setF({ ...f, slug: e.target.value })} /></Field>
    <Field label="City"><input value={f.city} onChange={(e) => setF({ ...f, city: e.target.value })} /></Field><Field label="Plan"><select value={f.plan_code} onChange={(e) => setF({ ...f, plan_code: e.target.value })}><option value="free">Free</option><option value="standard">Standard</option><option value="premium">Premium</option></select></Field></div>
    <h3 className="mb">Owner account</h3>{['full_name', 'email', 'password'].map((k) => <Field key={k} label={k.replace('_', ' ')}><input type={k === 'password' ? 'password' : 'text'} value={f.owner[k]} onChange={(e) => setF({ ...f, owner: { ...f.owner, [k]: e.target.value } })} /></Field>)}
    <button className="btn brass" disabled={!f.name || !f.slug || !f.owner.email || f.owner.password.length < 8} onClick={save}>Create salon</button></Modal>);
}
function Plans() {
  const toast = useToast(); const s = useLoad(() => api('/admin/plans', { tenant: null }));
  const save = async (p, v) => { try { await api(`/admin/plans/${p.code}`, { method: 'PUT', body: { monthly_price_pkr: +v.price, branch_limit: +v.b, staff_per_branch_limit: +v.s }, tenant: null }); toast('Plan saved'); s.reload(); } catch (e) { toast(e.message, true); } };
  return (<><PageHead title="Subscription plans" sub="Price and limits are enforced by the API (FR-49)" /><Load s={s}>{(l) => <div className="grid g3">{l.map((p) => <PlanCard key={p.code} p={p} save={save} />)}</div>}</Load></>);
}
function PlanCard({ p, save }) {
  const [v, setV] = useState({ price: p.monthly_price_pkr, b: p.branch_limit, s: p.staff_per_branch_limit });
  return (<div className="card"><div className="row between"><h3>{p.name}</h3><Badge>{p.tenants} salons</Badge></div>
    <Field label="Monthly price (PKR)"><input type="number" value={v.price} onChange={(e) => setV({ ...v, price: e.target.value })} /></Field><Field label="Branch limit"><input type="number" value={v.b} onChange={(e) => setV({ ...v, b: e.target.value })} /></Field><Field label="Staff per branch"><input type="number" value={v.s} onChange={(e) => setV({ ...v, s: e.target.value })} /></Field>
    <button className="btn sm brass" onClick={() => save(p, v)}>Save</button></div>);
}
function Audit() {
  const s = useLoad(() => api('/admin/audit', { tenant: null }));
  return (<><PageHead title="Platform audit" /><Load s={s}>{(l) => <div className="card flat tscroll"><table><thead><tr><th>When</th><th>Salon</th><th>Who</th><th>Action</th></tr></thead><tbody>{l.map((r) => <tr key={r.id}><td className="small">{fmtDT(r.created_at)}</td><td>{r.salon || '–'}</td><td>{r.actor || 'system'}</td><td><Badge s="brass">{r.action}</Badge></td></tr>)}</tbody></table></div>}</Load></>);
}
