import { useState } from 'react';
import { api, qs, session } from '../api';
import { useAuth } from '../App.jsx';
import { useBranch } from './StaffShell.jsx';
import { Load, useLoad, pkr, fmtDT, fmtDate, Badge, Modal, Stat, Bars, PageHead, Field, useToast, Empty, Stars, DAYS, hhmm, todayStr, addDays, useConfirm, auditText } from '../ui.jsx';

// ================= reports
export function ReportsPage() {
  const { me } = useAuth(); const { branchId } = useBranch(); const toast = useToast();
  const [r, setR] = useState({ from: addDays(todayStr(), -29), to: todayStr() });
  const s = useLoad(() => api('/reports/summary' + qs({ branch_id: branchId, ...r })), [branchId, r.from, r.to]);
  const exportCsv = async () => {
    const res = await api('/reports/export' + qs({ branch_id: branchId, ...r }), { raw: true });
    if (!res.ok) { toast((await res.json()).error, true); return; }
    const url = URL.createObjectURL(await res.blob()); const a = document.createElement('a'); a.href = url; a.download = `report-${r.from}-${r.to}.csv`; a.click();
  };
  return (<><PageHead title="Reports" sub="Revenue, bookings and performance"><input type="date" style={{ width: 'auto' }} value={r.from} onChange={(e) => setR({ ...r, from: e.target.value })} /><input type="date" style={{ width: 'auto' }} value={r.to} onChange={(e) => setR({ ...r, to: e.target.value })} /><button className="btn ghost" onClick={exportCsv}>Export CSV{me.tenant.features.export ? '' : ' (Premium)'}</button></PageHead>
    <Load s={s}>{(d) => (<>
      <div className="grid g4 mb"><Stat label="Revenue (net)" value={pkr(d.summary.revenue_pkr)} sub={`${pkr(d.summary.discounts)} in discounts`} /><Stat label="Bookings" value={d.summary.bookings} sub={`${d.summary.completed} completed · ${d.summary.cancelled} cancelled`} /><Stat label="Average ticket" value={pkr(d.summary.avg_ticket_pkr)} /><Stat label="No-show rate" value={d.summary.no_show_rate + '%'} sub={`Avg rating ${d.summary.rating.avg || '–'} (${d.summary.rating.count})`} /></div>
      <div className="grid g2 mb"><div className="card"><h3 className="mb">Daily revenue</h3>{d.daily.length ? <Bars data={d.daily} k="revenue" label={(x) => x.day ? fmtDate(x.day) : ''} fmt={pkr} /> : <Empty />}</div>
        <div className="card"><h3 className="mb">Booking sources</h3>{d.sources.map((x) => <div key={x.source} className="row between" style={{ padding: '6px 0' }}><span style={{ textTransform: 'capitalize' }}>{x.source.replace('_', ' ')}</span><b>{x.bookings}</b></div>)}</div></div>
      <div className="grid g2">
        <div className="card flat tscroll"><div style={{ padding: '14px 18px 0' }}><h3>Top services</h3></div><table><thead><tr><th>Service</th><th>Count</th><th>Revenue</th></tr></thead><tbody>{d.services.map((x) => <tr key={x.name}><td>{x.name}</td><td>{x.bookings}</td><td>{pkr(x.revenue)}</td></tr>)}</tbody></table></div>
        <div className="card flat tscroll"><div style={{ padding: '14px 18px 0' }}><h3>Professionals</h3></div><table><thead><tr><th>Name</th><th>Done</th><th>No-show</th><th>Revenue</th><th>Rating</th></tr></thead><tbody>{d.professionals.map((x) => <tr key={x.name}><td>{x.name}<div className="small muted">{x.role}</div></td><td>{x.completed}</td><td>{x.no_shows}</td><td>{pkr(x.revenue)}</td><td>{x.rating || '–'}</td></tr>)}</tbody></table></div></div>
      {d.branches.length > 1 && <div className="card flat tscroll mt"><div style={{ padding: '14px 18px 0' }}><h3>Branch comparison</h3></div><table><thead><tr><th>Branch</th><th>Completed</th><th>Revenue</th></tr></thead><tbody>{d.branches.map((x) => <tr key={x.branch_code}><td>{x.branch_code} · {x.name}</td><td>{x.completed}</td><td>{pkr(x.revenue)}</td></tr>)}</tbody></table></div>}</>)}</Load></>);
}

// ================= reviews
export function ReviewsPage() {
  const { can } = useAuth(); const { branchId } = useBranch(); const toast = useToast(); const s = useLoad(() => api('/reviews' + qs({ branch_id: branchId })), [branchId]);
  const mod = async (r, st) => { try { await api(`/reviews/${r.id}`, { method: 'PATCH', body: { moderation_status: st } }); toast('Updated'); s.reload(); } catch (e) { toast(e.message, true); } };
  return (<><PageHead title="Customer reviews" /><Load s={s}>{(d) => (<><div className="grid g3 mb"><Stat label="Average rating" value={d.average || '–'} sub={`${d.count} recent reviews`} /></div>
    <div className="card flat tscroll"><table><thead><tr><th>Date</th><th>Customer</th><th>Rating</th><th>Comment</th><th>Professional</th><th>Status</th><th /></tr></thead><tbody>{d.rows.map((r) => <tr key={r.id}><td>{fmtDate(r.created_at)}</td><td>{r.customer}</td><td><Stars n={r.rating} /></td><td>{r.comment}</td><td>{r.professional}<div className="small muted">{r.branch}</div></td><td><Badge s={r.moderation_status} /></td>
      <td className="right">{can('review.moderate') && (r.moderation_status === 'visible' ? <button className="btn sm ghost" onClick={() => mod(r, 'hidden')}>Hide</button> : <button className="btn sm ghost" onClick={() => mod(r, 'visible')}>Show</button>)}</td></tr>)}</tbody></table></div></>)}</Load></>);
}

// ================= branches, hours and policies
export function BranchesPage() {
  const { can } = useAuth(); const s = useLoad(() => api('/branches')); const [edit, setEdit] = useState(null); const [add, setAdd] = useState(false);
  return (<><PageHead title="Branches & policies" sub="Opening hours, cancellation, advance and no-show rules per branch">{can('branch.manage') && <button className="btn brass" onClick={() => setAdd(true)}>Add branch</button>}</PageHead>
    <Load s={s}>{(l) => <div className="grid g2">{l.map((b) => <div className="card" key={b.id}><div className="row between"><h3>{b.branch_code} · {b.name}</h3><Badge s={b.status} /></div><div className="small muted">{b.address}, {b.city} · {b.phone}</div>
      <div className="small mt8">{b.staff_count} active staff</div>
      {b.hours && <div className="small mt8">{b.hours.map((h) => <span key={h.weekday} style={{ marginRight: 8 }}>{DAYS[h.weekday]} {h.closed ? 'closed' : `${hhmm(h.open)}–${hhmm(h.close)}`}</span>)}</div>}
      {b.policy && <div className="row wrap mt8" style={{ gap: 6 }}><Badge>cancel ≥ {b.policy.cancel_window_hrs}h</Badge><Badge>{b.policy.advance_required ? `${b.policy.advance_percent}% advance` : 'no advance'}</Badge><Badge>buffer {b.policy.buffer_min}m</Badge><Badge>no-show: {String(b.policy.no_show_policy).replace('_', ' ')}</Badge></div>}
      {can('branch.manage') && <button className="btn sm ghost mt" onClick={() => setEdit(b)}>Edit</button>}</div>)}</div>}</Load>
    {edit && <BranchForm b={edit} onClose={() => setEdit(null)} done={() => { setEdit(null); s.reload(); }} />}{add && <NewBranch onClose={() => setAdd(false)} done={() => { setAdd(false); s.reload(); }} />}</>);
}
function BranchForm({ b, onClose, done }) {
  const toast = useToast(); const [f, setF] = useState({ name: b.name, address: b.address || '', phone: b.phone || '', status: b.status }); const [p, setP] = useState({ ...b.policy });
  const [h, setH] = useState(Array.from({ length: 7 }, (_, d) => { const x = (b.hours || []).find((y) => y.weekday === d); return { weekday: d, open: hhmm(x?.open) || '11:00', close: hhmm(x?.close) || '21:00', closed: !!x?.closed }; }));
  const up = (d, v) => setH((a) => a.map((r, i) => i === d ? { ...r, ...v } : r));
  const save = async () => { try { await api(`/branches/${b.id}`, { method: 'PUT', body: { ...f, policy: { cancel_window_hrs: +p.cancel_window_hrs, advance_required: !!p.advance_required, advance_percent: +p.advance_percent, buffer_min: +p.buffer_min, booking_horizon_days: +p.booking_horizon_days, slot_hold_min: +p.slot_hold_min, no_show_policy: p.no_show_policy }, hours: h } }); toast('Branch updated'); done(); } catch (e) { toast(e.message, true); } };
  return (<Modal title={`Edit ${b.name}`} onClose={onClose} wide>
    <div className="form2"><Field label="Name"><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field><Field label="Phone"><input value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field></div>
    <Field label="Address"><input value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} /></Field>
    <h3 className="mb">Opening hours</h3><div className="tscroll"><table><tbody>{h.map((r, d) => <tr key={d}><td>{DAYS[d]}</td><td><label className="row gap8" style={{ fontWeight: 500, margin: 0 }}><input type="checkbox" checked={r.closed} onChange={(e) => up(d, { closed: e.target.checked })} />closed</label></td><td><input type="time" disabled={r.closed} value={r.open} onChange={(e) => up(d, { open: e.target.value })} /></td><td><input type="time" disabled={r.closed} value={r.close} onChange={(e) => up(d, { close: e.target.value })} /></td></tr>)}</tbody></table></div>
    <h3 className="mt mb">Booking policies</h3><div className="form2">
      <Field label="Free cancellation window (hours)"><input type="number" value={p.cancel_window_hrs} onChange={(e) => setP({ ...p, cancel_window_hrs: e.target.value })} /></Field>
      <Field label="Buffer between bookings (min)"><input type="number" value={p.buffer_min} onChange={(e) => setP({ ...p, buffer_min: e.target.value })} /></Field>
      <Field label="Advance payment"><select value={p.advance_required ? '1' : ''} onChange={(e) => setP({ ...p, advance_required: !!e.target.value })}><option value="">Not required</option><option value="1">Required for online bookings</option></select></Field>
      <Field label="Advance %"><input type="number" value={p.advance_percent} onChange={(e) => setP({ ...p, advance_percent: e.target.value })} /></Field>
      <Field label="Slot hold (min)"><input type="number" value={p.slot_hold_min} onChange={(e) => setP({ ...p, slot_hold_min: e.target.value })} /></Field><Field label="Booking horizon (days)"><input type="number" value={p.booking_horizon_days} onChange={(e) => setP({ ...p, booking_horizon_days: e.target.value })} /></Field></div>
    <Field label="No-show policy"><select value={p.no_show_policy} onChange={(e) => setP({ ...p, no_show_policy: e.target.value })}><option value="advance_kept">Advance kept</option><option value="advance_refunded">Advance refunded</option><option value="warning_only">Warning only</option></select></Field>
    <button className="btn brass" onClick={save}>Save changes</button></Modal>);
}
function NewBranch({ onClose, done }) {
  const toast = useToast(); const [f, setF] = useState({ name: '', address: '', city: 'Karachi', phone: '' });
  const save = async () => { try { await api('/branches', { method: 'POST', body: f }); toast('Branch added'); done(); } catch (e) { toast(e.message, true); } };
  return (<Modal title="Add branch" onClose={onClose}>{['name', 'address', 'city', 'phone'].map((k) => <Field key={k} label={k}><input value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></Field>)}<div className="small muted mb">Your plan's branch limit is enforced when you save.</div><button className="btn brass" disabled={f.name.length < 2} onClick={save}>Add branch</button></Modal>);
}

// ================= subscription
export function SubscriptionPage() {
  const { can, reload } = useAuth(); const toast = useToast(); const confirm = useConfirm(); const s = useLoad(() => api('/subscription')); const plans = useLoad(() => api('/plans'));
  const change = async (code) => { if (!(await confirm(`Switch to the ${code} plan? This uses the demo payment gateway.`, { title: 'Change plan', confirmLabel: 'Switch plan' }))) return; try { await api('/subscription/change', { method: 'POST', body: { plan_code: code } }); toast('Plan changed'); s.reload(); reload(); } catch (e) { toast(e.message, true); } };
  return (<><PageHead title="Plan & billing" /><Load s={s}>{(d) => (<>
    <div className="card mb row between wrap"><div><div className="small muted">Current plan</div><h2>{d.tenant.plan_name}</h2><div className="small muted">{d.tenant.branch_limit} branch limit · {d.tenant.staff_per_branch_limit} staff per branch</div></div>
      <div><div className="small muted mb">Seats used per branch</div>{d.usage.per_branch.map((b) => <div key={b.id} className="row gap8 small" style={{ marginBottom: 4 }}><span style={{ width: 80 }}>{b.branch_code}</span><div style={{ width: 140, height: 8, background: 'var(--line)', borderRadius: 4 }}><div style={{ width: Math.min(100, 100 * b.staff / d.tenant.staff_per_branch_limit) + '%', height: 8, borderRadius: 4, background: b.staff >= d.tenant.staff_per_branch_limit ? 'var(--bad)' : 'var(--brass)' }} /></div><span>{b.staff}/{d.tenant.staff_per_branch_limit}</span></div>)}</div></div>
    <h2 className="mb">Plans</h2><Load s={plans}>{(l) => <div className="grid g3 mb">{l.map((p) => <div className="card" key={p.code} style={{ borderColor: p.code === d.tenant.plan ? 'var(--brass)' : undefined }}><div className="row between"><h3>{p.name}</h3>{p.code === d.tenant.plan && <Badge s="active">current</Badge>}</div><div className="mt8"><b style={{ fontSize: 22 }}>{pkr(p.monthly_price_pkr)}</b><span className="muted small"> / month</span></div>
      <ul className="small" style={{ paddingLeft: 18 }}><li>{p.branch_limit} branch{p.branch_limit > 1 ? 'es' : ''}</li><li>{p.staff_per_branch_limit} staff per branch</li><li>Custom roles: {p.features.custom_roles}</li><li>Memberships: {p.features.membership}</li><li>Audit log: {p.features.audit}</li><li>Report export: {p.features.export ? 'yes' : 'no'}</li><li>Support: {p.features.support}</li></ul>
      {can('subscription.manage') && p.code !== d.tenant.plan && <button className="btn brass sm" onClick={() => change(p.code)}>Switch to {p.name}</button>}</div>)}</div>}</Load>
    <h2 className="mb">Subscription history</h2><div className="card flat tscroll"><table><thead><tr><th>Plan</th><th>Cycle</th><th>Price</th><th>Period</th><th>Status</th></tr></thead><tbody>{d.history.map((h, i) => <tr key={i}><td>{h.plan_name}</td><td>{h.billing_cycle}</td><td>{pkr(h.price_snapshot_pkr)}</td><td>{fmtDate(h.starts_on)} – {fmtDate(h.ends_on)}</td><td><Badge s={h.status} /></td></tr>)}</tbody></table></div></>)}</Load></>);
}

// ================= audit
export function AuditPage() {
  const s = useLoad(() => api('/audit?limit=150'));
  return (<><PageHead title="Audit log" /><Load s={s}>{(d) => (<><div className="small muted mb">Visibility on your plan: <b>{d.level}</b></div><div className="card flat tscroll"><table><thead><tr><th>When</th><th>Who</th><th>What happened</th><th>Type</th></tr></thead><tbody>{d.rows.map((r) => <tr key={r.id}><td className="small">{fmtDT(r.created_at)}</td><td>{r.actor || 'system'}</td><td>{auditText(r)}</td><td><Badge s="brass">{String(r.action).split('.')[0]}</Badge></td></tr>)}</tbody></table></div></>)}</Load></>);
}

// ================= membership packages
export function MembershipsPage() {
  const { can } = useAuth(); const toast = useToast(); const pk = useLoad(() => api('/packages')); const ms = useLoad(() => api('/memberships')); const [edit, setEdit] = useState(null);
  return (<><PageHead title="Memberships" sub="Packages your customers can buy">{can('membership.manage') && <button className="btn brass" onClick={() => setEdit({})}>New package</button>}</PageHead>
    <Load s={pk}>{(l) => <div className="grid g4 mb">{l.map((p) => <div className="card" key={p.id}><div className="row between"><b>{p.name}</b><Badge s={p.active ? 'active' : 'suspended'}>{p.active ? 'on' : 'off'}</Badge></div><div className="small muted">{p.benefits}</div><div className="mt8"><b>{pkr(p.price_pkr)}</b> <span className="small muted">/ {p.validity_days} days</span></div><div className="small mt8">{p.discount_percent}% off{p.session_count ? ` · ${p.session_count} sessions` : ''}</div><div className="small muted">{p.active_members} active members</div>{can('membership.manage') && <button className="btn sm ghost mt" onClick={() => setEdit(p)}>Edit</button>}</div>)}</div>}</Load>
    <h2 className="mb">Active memberships</h2><Load s={ms}>{(l) => <div className="card flat tscroll"><table><thead><tr><th>Customer</th><th>Package</th><th>Valid until</th><th>Sessions left</th><th>Status</th></tr></thead><tbody>{l.slice(0, 40).map((m) => <tr key={m.id}><td>{m.customer}</td><td>{m.package}</td><td>{fmtDate(m.ends_on)}</td><td>{m.remaining_usage ?? '–'}</td><td><Badge s={m.status} /></td></tr>)}</tbody></table></div>}</Load>
    {edit && <PackageForm p={edit} onClose={() => setEdit(null)} done={() => { setEdit(null); pk.reload(); toast('Saved'); }} />}</>);
}
function PackageForm({ p, onClose, done }) {
  const toast = useToast(); const [f, setF] = useState({ name: p.name || '', kind: p.kind || 'monthly', price_pkr: p.price_pkr || 0, validity_days: p.validity_days || 30, discount_percent: p.discount_percent || 0, session_count: p.session_count || '', benefits: p.benefits || '', active: p.active ?? true });
  const save = async () => { try { const body = { ...f, price_pkr: +f.price_pkr, validity_days: +f.validity_days, discount_percent: +f.discount_percent, session_count: f.session_count ? +f.session_count : null }; await api(p.id ? `/packages/${p.id}` : '/packages', { method: p.id ? 'PUT' : 'POST', body }); done(); } catch (e) { toast(e.message, true); } };
  return (<Modal title={p.id ? 'Edit package' : 'New package'} onClose={onClose}>
    <div className="form2"><Field label="Name"><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field><Field label="Type"><select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}><option value="monthly">Monthly</option><option value="yearly">Annual</option><option value="custom">Custom / sessions</option></select></Field>
      <Field label="Price (PKR)"><input type="number" value={f.price_pkr} onChange={(e) => setF({ ...f, price_pkr: e.target.value })} /></Field><Field label="Validity (days)"><input type="number" value={f.validity_days} onChange={(e) => setF({ ...f, validity_days: e.target.value })} /></Field>
      <Field label="Discount %"><input type="number" value={f.discount_percent} onChange={(e) => setF({ ...f, discount_percent: e.target.value })} /></Field><Field label="Session count (optional)"><input type="number" value={f.session_count} onChange={(e) => setF({ ...f, session_count: e.target.value })} /></Field></div>
    <Field label="Benefits"><input value={f.benefits} onChange={(e) => setF({ ...f, benefits: e.target.value })} /></Field>
    <label className="row gap8 mb" style={{ fontWeight: 500 }}><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} />Available for sale</label><button className="btn brass" onClick={save}>Save</button></Modal>);
}
