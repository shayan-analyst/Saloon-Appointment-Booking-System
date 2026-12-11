import { useState } from 'react';
import { api } from '../api';
import { Shell } from './Customer.jsx';
import { Load, useLoad, pkr, fmtDT, fmtDate, Badge, Modal, Stat, PageHead, Field, useToast, useConfirm, auditText } from '../ui.jsx';

export function AdminApp({ path }) {
  const nav = [['Platform', [['/app/overview', 'Dashboard'], ['/app/salons', 'Salons'], ['/app/plans', 'Subscription plans'], ['/app/audit', 'Platform audit']]]];
  const p = path === '/app' ? '/app/overview' : path;
  const Page = { '/app/overview': Overview, '/app/salons': Salons, '/app/plans': Plans, '/app/audit': Audit }[p] || Overview;
  return <Shell nav={nav} path={p} sub="Application owner" roleLabel="Super Admin"><Page /></Shell>;
}

const mlabel = (m) => new Date(m + '-01T00:00:00Z').toLocaleDateString('en-GB', { month: 'short', year: '2-digit', timeZone: 'UTC' });
const FEATURE_LABEL = { custom_roles: 'Custom roles', membership: 'Memberships', audit: 'Audit log', export: 'Report export', multi_branch_reports: 'Multi-branch reports', support: 'Support' };
const featText = (k, v) => (typeof v === 'boolean' ? (v ? FEATURE_LABEL[k] : null) : `${FEATURE_LABEL[k]}: ${v}`);

// ---------------------------------------------------------------- dashboard
function Overview() {
  const [n, setN] = useState(3); const [add, setAdd] = useState(false); const [open, setOpen] = useState(null);
  const s = useLoad(() => api(`/admin/stats?months=${n}`, { tenant: null }), [n]);
  return (<><PageHead title="Platform dashboard" sub="Every salon, branch and subscription on GroomSlots">
    <select style={{ width: 'auto' }} value={n} onChange={(e) => setN(+e.target.value)}><option value={3}>Last 3 months</option><option value={6}>Last 6 months</option><option value={12}>Last 12 months</option></select>
    <button className="btn brass" onClick={() => setAdd(true)}>+ Onboard salon</button></PageHead>
    <Load s={s}>{(d) => {
      const maxB = Math.max(1, ...d.monthly.map((m) => m.bookings)); const maxR = Math.max(1, ...d.monthly.map((m) => m.revenue));
      return (<>
        <div className="grid g4 mb">
          <Stat label="Salons" value={d.tenants.total} sub={`${d.tenants.active} active${Number(d.tenants.suspended) ? ` · ${d.tenants.suspended} suspended` : ''}${d.new_salons_30d ? ` · ${d.new_salons_30d} new this month` : ''}`} />
          <Stat label="Branches" value={d.totals.branches} sub={`${d.totals.staff} staff members`} />
          <Stat label="Customers" value={Number(d.totals.customers).toLocaleString()} sub={`${Number(d.totals.bookings).toLocaleString()} bookings`} />
          <Stat label="Subscription revenue" value={pkr(d.mrr_pkr)} sub="per month (MRR)" />
          <Stat label="Booking payments" value={pkr(d.totals.gmv_pkr)} sub="processed by all salons" /></div>
        <div className="grid g2 mb">
          <div className="card"><h3 className="mb">Bookings &amp; revenue by month (all salons)</h3>
            {d.monthly.map((m) => (<div key={m.month} style={{ display: 'grid', gridTemplateColumns: '54px 1fr', gap: 10, padding: '5px 0', alignItems: 'center' }}><b className="small">{mlabel(m.month)}</b>
              <div><div className="sbar"><i style={{ width: `${100 * m.bookings / maxB * .62}%` }} />{m.bookings.toLocaleString()} bookings</div><div className="sbar rev"><i style={{ width: `${100 * m.revenue / maxR * .62}%` }} />{pkr(m.revenue)}</div></div></div>))}</div>
          <div className="card"><h3 className="mb">Plans</h3>{d.by_plan.map((p) => <div key={p.code} className="row between" style={{ padding: '8px 0', borderBottom: '1px solid var(--line)' }}><span>{p.name}</span><b>{p.tenants} salon{p.tenants == 1 ? '' : 's'}</b></div>)}
            <div className="small muted mt8">Custom plans can be created under Subscription plans and assigned to any salon.</div></div></div>
        <h2 className="mb">Salons</h2>
        {d.salons.map((t) => {
          const tb = t.months.reduce((a, m) => a + m.bookings, 0); const tr = t.months.reduce((a, m) => a + m.revenue, 0);
          return (<div key={t.id} className="card mb salon-card">
            <div><div className="row between"><h3 style={{ fontSize: 19 }}>{t.name}</h3><Badge s={t.status} /></div>
              <div className="small muted">{t.city || '—'} · slug <b>{t.slug}</b></div>
              <div className="mt8"><Badge s="brass">{t.plan}</Badge> <span className="small muted">{pkr(t.monthly_price_pkr)}/mo · up to {t.branch_limit} branch{t.branch_limit > 1 ? 'es' : ''}, {t.staff_per_branch_limit} staff each</span></div>
              <div className="mt8">{t.branches.map((b) => <span key={b.branch_code} className="pill" title={b.status}>{b.branch_code} · {b.name}</span>)}</div>
              <div className="small mt8">{t.branches.length} branch{t.branches.length === 1 ? '' : 'es'} · {t.staff} staff · {t.customers} customers</div>
              <div className="small muted">Owner: {t.owner || '—'} {t.owner_email && `(${t.owner_email})`}</div>
              <button className="btn sm ghost mt8" onClick={() => setOpen(t.id)}>Manage salon</button></div>
            <div><div className="mcols">{t.months.map((m) => (<div key={m.month} className="mcell"><div className="small muted">{mlabel(m.month)}</div><b>{m.bookings}</b><div className="small">{m.revenue ? pkr(m.revenue) : '—'}</div></div>))}</div>
              <div className="small muted mt8">Last {n} months: <b style={{ color: 'var(--ink)' }}>{tb.toLocaleString()}</b> bookings · <b style={{ color: 'var(--ink)' }}>{pkr(tr)}</b> collected</div></div></div>);
        })}</>);
    }}</Load>
    {open && <TenantModal id={open} onClose={() => setOpen(null)} changed={s.reload} />}{add && <Onboard onClose={() => setAdd(false)} done={() => { setAdd(false); s.reload(); }} />}</>);
}

// ---------------------------------------------------------------- salons
function Salons() {
  const toast = useToast(); const confirm = useConfirm(); const s = useLoad(() => api('/admin/tenants', { tenant: null })); const [open, setOpen] = useState(null); const [add, setAdd] = useState(false);
  const patch = async (id, body) => { try { await api(`/admin/tenants/${id}`, { method: 'PATCH', body, tenant: null }); toast('Updated'); s.reload(); return true; } catch (e) { toast(e.message, true); return false; } };
  return (<><PageHead title="Salons" sub="Onboard a salon, change its plan or suspend it"><button className="btn brass" onClick={() => setAdd(true)}>+ Onboard salon</button></PageHead>
    <Load s={s}>{(l) => <div className="card flat tscroll"><table><thead><tr><th>Salon</th><th>Owner</th><th>Plan</th><th>Branches</th><th>Staff</th><th>Customers</th><th>Bookings 30d</th><th>Status</th><th /></tr></thead><tbody>{l.map((t) => <tr key={t.id}><td><b>{t.name}</b><div className="small muted">{t.slug} · {t.city}</div></td><td>{t.owner}<div className="small muted">{t.owner_email}</div></td><td><Badge s="brass">{t.plan}</Badge></td><td>{t.branches}/{t.branch_limit}</td><td>{t.staff}</td><td>{t.customers}</td><td>{t.bookings_30d}</td><td><Badge s={t.status} /></td>
      <td className="right"><button className="btn sm ghost" onClick={() => setOpen(t.id)}>Open</button> {t.status === 'suspended' ? <button className="btn sm brass" onClick={() => patch(t.id, { status: 'active' })}>Reactivate</button> : <button className="btn sm danger" onClick={async () => (await confirm(`Suspend ${t.name}? Everyone who works there, and its customers, will be blocked until you reactivate it.`, { title: 'Suspend salon', confirmLabel: 'Suspend', danger: true })) && patch(t.id, { status: 'suspended' })}>Suspend</button>}</td></tr>)}</tbody></table></div>}</Load>
    {open && <TenantModal id={open} onClose={() => setOpen(null)} changed={s.reload} />}{add && <Onboard onClose={() => setAdd(false)} done={() => { setAdd(false); s.reload(); }} />}</>);
}
function TenantModal({ id, onClose, changed }) {
  const toast = useToast(); const s = useLoad(() => api(`/admin/tenants/${id}`, { tenant: null }), [id]); const plans = useLoad(() => api('/admin/plans', { tenant: null }));
  const setPlan = async (code) => { try { await api(`/admin/tenants/${id}`, { method: 'PATCH', body: { plan_code: code }, tenant: null }); toast('Plan changed'); s.reload(); changed?.(); } catch (e) { toast(e.message, true); } };
  return (<Modal title="Salon detail" onClose={onClose} wide><Load s={s}>{(t) => (<><div className="row between"><div><h2>{t.name}</h2><div className="muted small">{t.legal_name ? t.legal_name + ' · ' : ''}{t.contact_email} · {t.slug}</div></div><Badge s={t.status} /></div>
    <h3 className="mt mb">Subscription plan</h3><div className="row wrap">{(plans.data || []).map((p) => <button key={p.code} className={'btn sm ' + (t.plan_code === p.code ? 'brass' : 'ghost')} onClick={() => t.plan_code !== p.code && setPlan(p.code)}>{p.name} · {pkr(p.monthly_price_pkr)}</button>)}</div>
    <div className="small muted mt8">Create negotiated plans under Subscription plans; they appear here automatically.</div>
    <h3 className="mt mb">Branches</h3>{t.branches.map((b) => <div key={b.id} className="row between small" style={{ padding: '4px 0' }}><span>{b.branch_code} · {b.name}</span><span>{b.staff} staff · <Badge s={b.status} /></span></div>)}
    <h3 className="mt mb">Subscriptions</h3>{t.subscriptions.map((x, i) => <div key={i} className="row between small" style={{ padding: '4px 0' }}><span>{x.plan} · {x.billing_cycle} · {pkr(x.price_snapshot_pkr)}</span><Badge s={x.status} /></div>)}
    <h3 className="mt mb">Recent activity</h3>{t.audit.map((a, i) => <div key={i} className="small" style={{ padding: '3px 0' }}>{fmtDT(a.created_at)} · {a.actor || 'system'} · <b>{a.action}</b></div>)}</>)}</Load></Modal>);
}
function Onboard({ onClose, done }) {
  const toast = useToast(); const plans = useLoad(() => api('/admin/plans', { tenant: null }));
  const [f, setF] = useState({ name: '', slug: '', city: 'Karachi', plan_code: 'free', owner: { full_name: '', email: '', password: '' } }); const [made, setMade] = useState(null);
  const save = async () => { try { await api('/admin/tenants', { method: 'POST', body: f, tenant: null }); setMade(f); } catch (e) { toast(e.message, true); } };
  if (made) return (<Modal title="Salon is live" onClose={done}><p>{made.name} has been created with its first branch. Give these details to the owner — they can log in right now and start adding staff, services and customers.</p>
    <div className="card" style={{ background: '#faf6ee' }}><div className="small muted">Login email</div><b>{made.owner.email}</b><div className="small muted mt8">Password</div><b>{made.owner.password}</b><div className="small muted mt8">Public booking page</div><b>#/s/{made.slug}</b></div>
    <div className="row mt"><button className="btn brass" onClick={done}>Done</button><a className="btn ghost" href="#/login" onClick={() => { try { sessionStorage.removeItem('gs_tried'); } catch { /* ignore */ } }}>See it on the login page</a></div></Modal>);
  return (<Modal title="Onboard a salon" onClose={onClose}><div className="form2"><Field label="Salon name"><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value, slug: e.target.value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') })} /></Field><Field label="Address slug"><input value={f.slug} onChange={(e) => setF({ ...f, slug: e.target.value })} /></Field>
    <Field label="City"><input value={f.city} onChange={(e) => setF({ ...f, city: e.target.value })} /></Field><Field label="Plan"><select value={f.plan_code} onChange={(e) => setF({ ...f, plan_code: e.target.value })}>{(plans.data || [{ code: 'free', name: 'Free' }]).map((p) => <option key={p.code} value={p.code}>{p.name}{p.monthly_price_pkr ? ` · ${pkr(p.monthly_price_pkr)}` : ''}</option>)}</select></Field></div>
    <h3 className="mb">Owner account</h3>{[['full_name', 'Full name'], ['email', 'Email'], ['password', 'Password (min 8)']].map(([k, l]) => <Field key={k} label={l}><input type={k === 'password' ? 'text' : 'text'} value={f.owner[k]} onChange={(e) => setF({ ...f, owner: { ...f.owner, [k]: e.target.value } })} /></Field>)}
    <button className="btn brass" disabled={!f.name || !f.slug || !f.owner.email || !f.owner.full_name || f.owner.password.length < 8} onClick={save}>Create salon</button></Modal>);
}

// ---------------------------------------------------------------- plans
function Plans() {
  const toast = useToast(); const s = useLoad(() => api('/admin/plans', { tenant: null })); const [add, setAdd] = useState(false);
  const save = async (p, v) => { try { await api(`/admin/plans/${p.code}`, { method: 'PUT', body: { monthly_price_pkr: +v.price, branch_limit: +v.b, staff_per_branch_limit: +v.s }, tenant: null }); toast('Plan saved'); s.reload(); } catch (e) { toast(e.message, true); } };
  return (<><PageHead title="Subscription plans" sub="Price, limits and features are enforced by the API"><button className="btn brass" onClick={() => setAdd(true)}>+ Custom plan</button></PageHead>
    <Load s={s}>{(l) => <div className="grid g3">{l.map((p) => <PlanCard key={p.code} p={p} save={save} />)}</div>}</Load>
    {add && <CustomPlan onClose={() => setAdd(false)} done={() => { setAdd(false); s.reload(); }} />}</>);
}
function PlanCard({ p, save }) {
  const [v, setV] = useState({ price: p.monthly_price_pkr, b: p.branch_limit, s: p.staff_per_branch_limit });
  return (<div className="card"><div className="row between"><h3>{p.name}</h3><div className="row gap8">{p.features?.custom && <Badge s="info">custom</Badge>}<Badge>{p.tenants} salons</Badge></div></div>
    <div className="mt8">{Object.entries(p.features || {}).map(([k, x]) => FEATURE_LABEL[k] && featText(k, x) && <span key={k} className="pill">{featText(k, x)}</span>)}</div>
    <div className="mt"><Field label="Monthly price (PKR)"><input type="number" value={v.price} onChange={(e) => setV({ ...v, price: e.target.value })} /></Field><Field label="Branch limit"><input type="number" value={v.b} onChange={(e) => setV({ ...v, b: e.target.value })} /></Field><Field label="Staff per branch"><input type="number" value={v.s} onChange={(e) => setV({ ...v, s: e.target.value })} /></Field></div>
    <button className="btn sm brass" onClick={() => save(p, v)}>Save</button></div>);
}
function CustomPlan({ onClose, done }) {
  const toast = useToast();
  const [f, setF] = useState({ name: '', price: 9999, b: 3, s: 8, custom_roles: 'tenant', membership: 'standard', audit: 'expanded', support: 'standard', export: false, multi_branch_reports: true });
  const sel = (k, opts) => <select value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })}>{opts.map((o) => <option key={o}>{o}</option>)}</select>;
  const save = async () => {
    try { await api('/admin/plans', { method: 'POST', tenant: null, body: { name: f.name, monthly_price_pkr: +f.price, branch_limit: +f.b, staff_per_branch_limit: +f.s, features: { custom_roles: f.custom_roles, membership: f.membership, audit: f.audit, support: f.support, export: f.export, multi_branch_reports: f.multi_branch_reports } } }); toast('Custom plan created. Assign it from any salon.'); done(); } catch (e) { toast(e.message, true); }
  };
  return (<Modal title="Create custom plan" onClose={onClose}><Field label="Plan name"><input value={f.name} placeholder="e.g. Enterprise – Glow Theory" onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
    <div className="form2"><Field label="Monthly price (PKR)"><input type="number" value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} /></Field><Field label="Branches allowed"><input type="number" value={f.b} onChange={(e) => setF({ ...f, b: e.target.value })} /></Field>
      <Field label="Staff per branch"><input type="number" value={f.s} onChange={(e) => setF({ ...f, s: e.target.value })} /></Field><Field label="Support">{sel('support', ['standard', 'priority'])}</Field>
      <Field label="Custom roles">{sel('custom_roles', ['basic', 'tenant', 'advanced'])}</Field><Field label="Membership packages">{sel('membership', ['basic', 'standard', 'custom'])}</Field><Field label="Audit log">{sel('audit', ['own', 'expanded', 'advanced'])}</Field></div>
    <div className="row wrap mb"><label className="row gap8" style={{ margin: 0 }}><input type="checkbox" checked={f.export} onChange={(e) => setF({ ...f, export: e.target.checked })} /> Report export</label><label className="row gap8" style={{ margin: 0 }}><input type="checkbox" checked={f.multi_branch_reports} onChange={(e) => setF({ ...f, multi_branch_reports: e.target.checked })} /> Multi-branch reports</label></div>
    <button className="btn brass" disabled={f.name.length < 2} onClick={save}>Create plan</button></Modal>);
}

function Audit() {
  const s = useLoad(() => api('/admin/audit', { tenant: null }));
  return (<><PageHead title="Platform audit" /><Load s={s}>{(l) => <div className="card flat tscroll"><table><thead><tr><th>When</th><th>Salon</th><th>Who</th><th>Action</th></tr></thead><tbody>{l.map((r) => <tr key={r.id}><td className="small">{fmtDT(r.created_at)}</td><td>{r.salon || '–'}</td><td>{r.actor || 'system'}</td><td>{auditText(r)} <Badge s="brass">{r.action}</Badge></td></tr>)}</tbody></table></div>}</Load></>);
}
