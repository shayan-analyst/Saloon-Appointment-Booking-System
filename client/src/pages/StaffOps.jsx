import { useState } from 'react';
import { api, qs } from '../api';
import { useAuth } from '../App.jsx';
import { useBranch } from './StaffShell.jsx';
import { Load, useLoad, pkr, fmtDT, fmtDate, fmtTime, Badge, Modal, Stat, PageHead, Field, useToast, Empty, Tabs, DAYS, hhmm, todayStr, addDays, useConfirm } from '../ui.jsx';

const PRO = ['Barber', 'Hair Stylist', 'Spa Therapist'];
const DESIG = [...PRO, 'Receptionist', 'Cleaner', 'Branch Manager', 'Other'];

// ================= services
export function ServicesPage() {
  const { can } = useAuth(); const { branches } = useBranch(); const toast = useToast();
  const s = useLoad(() => api('/services')); const cats = useLoad(() => api('/categories')); const [edit, setEdit] = useState(null);
  return (<><PageHead title="Service catalogue" sub="Services, durations, prices and where each is offered">{can('service.manage') && <button className="btn brass" onClick={() => setEdit({})}>Add service</button>}</PageHead>
    <Load s={s}>{(l) => [...new Set(l.map((x) => x.category))].map((c) => (
      <div key={c} className="mb"><h2 className="mb">{c}</h2><div className="card flat tscroll"><table><thead><tr><th>Service</th><th>Duration</th><th>Price</th><th>For</th><th>Branches</th><th>Status</th></tr></thead><tbody>
        {l.filter((x) => x.category === c).map((x) => <tr key={x.id} style={{ cursor: can('service.manage') ? 'pointer' : 'default' }} onClick={() => can('service.manage') && setEdit(x)}><td><b>{x.name}</b><div className="small muted">{x.description}</div></td><td>{x.duration_min} min</td><td>{pkr(x.price_pkr)}</td><td className="small">{(x.eligible_designations || []).join(', ')}</td><td>{(x.branches || []).filter((b) => b.active).length}/{branches.length}</td><td><Badge s={x.active ? 'active' : 'suspended'}>{x.active ? 'active' : 'off'}</Badge></td></tr>)}</tbody></table></div></div>))}</Load>
    {edit && <ServiceForm svc={edit} cats={cats.data || []} branches={branches} onClose={() => setEdit(null)} done={() => { setEdit(null); s.reload(); cats.reload(); toast('Saved'); }} />}</>);
}
function ServiceForm({ svc, cats, branches, onClose, done }) {
  const toast = useToast();
  const [f, setF] = useState({ name: svc.name || '', description: svc.description || '', category_id: svc.category_id || cats[0]?.id, duration_min: svc.duration_min || 30, buffer_min: svc.buffer_min || 0, price_pkr: svc.price_pkr || 0, eligible_designations: svc.eligible_designations || ['Barber'], active: svc.active ?? true, branch_ids: svc.branches ? svc.branches.filter((b) => b.active).map((b) => b.branch_id) : branches.map((b) => b.id) });
  const [newCat, setNewCat] = useState('');
  const tog = (k, v) => setF((p) => ({ ...p, [k]: p[k].includes(v) ? p[k].filter((x) => x !== v) : [...p[k], v] }));
  const save = async () => {
    try {
      let category_id = f.category_id;
      if (newCat) category_id = (await api('/categories', { method: 'POST', body: { name: newCat } })).id;
      const body = { ...f, category_id, duration_min: +f.duration_min, buffer_min: +f.buffer_min, price_pkr: +f.price_pkr, description: f.description || null };
      await api(svc.id ? `/services/${svc.id}` : '/services', { method: svc.id ? 'PUT' : 'POST', body }); done();
    } catch (e) { toast(e.message, true); }
  };
  return (<Modal title={svc.id ? 'Edit service' : 'New service'} onClose={onClose} wide>
    <div className="form2"><Field label="Name"><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
      <Field label="Category"><select value={f.category_id} onChange={(e) => setF({ ...f, category_id: e.target.value })}>{cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select><input className="mt8" placeholder="…or type a new category" value={newCat} onChange={(e) => setNewCat(e.target.value)} /></Field>
      <Field label="Duration (min)"><input type="number" value={f.duration_min} onChange={(e) => setF({ ...f, duration_min: e.target.value })} /></Field><Field label="Price (PKR)"><input type="number" value={f.price_pkr} onChange={(e) => setF({ ...f, price_pkr: e.target.value })} /></Field></div>
    <Field label="Description"><input value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
    <Field label="Who can perform it"><div className="row wrap">{PRO.map((p) => <label key={p} className="row gap8" style={{ fontWeight: 500 }}><input type="checkbox" checked={f.eligible_designations.includes(p)} onChange={() => tog('eligible_designations', p)} />{p}</label>)}</div></Field>
    <Field label="Offered at"><div className="row wrap">{branches.map((b) => <label key={b.id} className="row gap8" style={{ fontWeight: 500 }}><input type="checkbox" checked={f.branch_ids.includes(b.id)} onChange={() => tog('branch_ids', b.id)} />{b.name}</label>)}</div></Field>
    <label className="row gap8" style={{ fontWeight: 500 }}><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} />Active (bookable)</label>
    <div className="mt"><button className="btn brass" onClick={save}>Save service</button></div></Modal>);
}

// ================= employees
export function EmployeesPage() {
  const { can } = useAuth(); const { branchId } = useBranch(); const [f, setF] = useState({ designation: '', status: '', q: '' }); const [open, setOpen] = useState(null); const [add, setAdd] = useState(false);
  const s = useLoad(() => api('/employees' + qs({ branch_id: branchId, ...f })), [branchId, f.designation, f.status, f.q]);
  return (<><PageHead title="Employees" sub="Job designation and application role are managed separately">{can('staff.manage') && <button className="btn brass" onClick={() => setAdd(true)}>Add employee</button>}</PageHead>
    <div className="row wrap mb"><select style={{ width: 'auto' }} value={f.designation} onChange={(e) => setF({ ...f, designation: e.target.value })}><option value="">All designations</option>{DESIG.map((d) => <option key={d}>{d}</option>)}</select>
      <select style={{ width: 'auto' }} value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}><option value="">Any status</option><option>active</option><option>suspended</option><option>deactivated</option></select><input style={{ maxWidth: 240 }} placeholder="Search" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} /></div>
    <Load s={s}>{(l) => <div className="card flat tscroll"><table><thead><tr><th>Code</th><th>Name</th><th>Designation</th><th>Application role</th><th>Branches</th><th>Status</th></tr></thead><tbody>
      {l.map((e) => <tr key={e.id} style={{ cursor: 'pointer' }} onClick={() => setOpen(e.id)}><td className="small">{e.employee_code}</td><td><b>{e.full_name}</b><div className="small muted">{e.email}</div></td><td>{e.job_designation}</td><td className="small">{[...new Set((e.roles || []).map((r) => r.role))].join(', ')}</td><td className="small">{(e.branches || []).map((b) => b.code).join(', ')}</td><td><Badge s={e.status} /></td></tr>)}</tbody></table><div className="small muted" style={{ padding: 10 }}>{l.length} employees</div></div>}</Load>
    {add && <EmployeeForm onClose={() => setAdd(false)} done={() => { setAdd(false); s.reload(); }} />}{open && <EmployeeModal id={open} onClose={() => setOpen(null)} changed={s.reload} />}</>);
}
function EmployeeForm({ onClose, done }) {
  const { branches } = useBranch(); const toast = useToast(); const roles = useLoad(() => api('/roles').catch(() => []));
  const [f, setF] = useState({ full_name: '', email: '', phone: '', job_designation: 'Barber', branch_ids: branches.length === 1 ? [branches[0].id] : [], role_id: '' }); const [res, setRes] = useState(null);
  const save = async () => { try { const body = { ...f, role_id: f.role_id || undefined, phone: f.phone || undefined }; setRes(await api('/employees', { method: 'POST', body })); } catch (e) { toast(e.message, true); } };
  if (res) return (<Modal title="Employee created" onClose={done}><p>Login: <b>{res.email}</b><br />Employee code: <b>{res.employee_code}</b><br />Temporary password: <b>{res.temp_password}</b></p><p className="muted small">Share the password securely; the employee should change it after first login.</p><button className="btn" onClick={done}>Done</button></Modal>);
  return (<Modal title="Add employee" onClose={onClose} wide>
    <div className="form2"><Field label="Full name"><input value={f.full_name} onChange={(e) => setF({ ...f, full_name: e.target.value })} /></Field><Field label="Email (login)"><input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
      <Field label="Phone"><input value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
      <Field label="Job designation" hint="What they do at the salon (HR title)"><select value={f.job_designation} onChange={(e) => setF({ ...f, job_designation: e.target.value })}>{DESIG.map((d) => <option key={d}>{d}</option>)}</select></Field></div>
    <Field label="Application role" hint="What they may do in the system. Leave on default for the designation's template."><select value={f.role_id} onChange={(e) => setF({ ...f, role_id: e.target.value })}><option value="">Default for designation</option>{(roles.data || []).filter((r) => r.code !== 'owner').map((r) => <option key={r.id} value={r.id}>{r.name}{r.is_template ? '' : ' (custom)'}</option>)}</select></Field>
    <Field label="Works at">{<div className="row wrap">{branches.map((b) => <label key={b.id} className="row gap8" style={{ fontWeight: 500 }}><input type="checkbox" checked={f.branch_ids.includes(b.id)} onChange={() => setF((p) => ({ ...p, branch_ids: p.branch_ids.includes(b.id) ? p.branch_ids.filter((x) => x !== b.id) : [...p.branch_ids, b.id] }))} />{b.name}</label>)}</div>}</Field>
    <div className="small muted mb">Seat limits of your plan are checked on the server for each branch.</div><button className="btn brass" disabled={!f.full_name || !f.email || !f.branch_ids.length} onClick={save}>Create employee</button></Modal>);
}
function EmployeeModal({ id, onClose, changed }) {
  const { can } = useAuth(); const toast = useToast(); const [tab, setTab] = useState('profile');
  const s = useLoad(() => api(`/employees/${id}`), [id]); const roles = useLoad(() => can('staff.role.assign') ? api('/roles') : Promise.resolve([]));
  const svcs = useLoad(() => api('/services'));
  const run = async (fn, msg) => { try { await fn(); toast(msg); s.reload(); changed(); } catch (e) { toast(e.message, true); } };
  return (<Modal title="Employee" onClose={onClose} wide><Load s={s}>{(e) => (<>
    <div className="row between wrap"><div><h2>{e.full_name}</h2><div className="muted small">{e.employee_code} · {e.job_designation} · {e.email}</div></div><Badge s={e.status} /></div>
    <Tabs value={tab} onChange={setTab} tabs={[['profile', 'Profile'], ['roles', 'Role & permissions'], ...(PRO.includes(e.job_designation) ? [['skills', 'Services'], ['shifts', 'Shifts']] : []), ['time', 'Time off']]} />
    {tab === 'profile' && <div>{e.is_owner ? <div className="muted">Owner account.</div> : can('staff.manage') && <div className="row wrap">
      {e.status !== 'active' && <button className="btn sm brass" onClick={() => run(() => api(`/employees/${id}`, { method: 'PATCH', body: { status: 'active' } }), 'Reactivated')}>Activate</button>}
      {e.status === 'active' && <button className="btn sm ghost" onClick={() => run(() => api(`/employees/${id}`, { method: 'PATCH', body: { status: 'suspended' } }), 'Suspended')}>Suspend</button>}
      {e.status !== 'deactivated' && <button className="btn sm danger" onClick={() => run(() => api(`/employees/${id}`, { method: 'PATCH', body: { status: 'deactivated' } }), 'Deactivated, seat freed')}>Deactivate</button>}</div>}
      <h3 className="mt mb">Branches</h3><div>{(e.branches || []).map((b) => <Badge key={b.id} s="brass">{b.name}</Badge>)}</div>
      <h3 className="mt mb">Recent attendance</h3>{e.attendance.length ? e.attendance.slice(0, 6).map((a, i) => <div key={i} className="small">{a.event_type.replace('_', ' ')} · {fmtDT(a.event_time)} <span className="muted">({a.source})</span></div>) : <div className="muted small">No records.</div>}</div>}
    {tab === 'roles' && <RoleEditor e={e} roles={roles.data || []} canEdit={can('staff.role.assign') && !e.is_owner} done={() => { s.reload(); changed(); }} />}
    {tab === 'skills' && <Skills e={e} svcs={svcs.data || []} canEdit={can('staff.manage')} done={() => s.reload()} />}
    {tab === 'shifts' && <Shifts e={e} canEdit={can('staff.schedule.manage')} done={() => s.reload()} />}
    {tab === 'time' && <TimeOff e={e} done={() => s.reload()} />}</>)}</Load></Modal>);
}
function RoleEditor({ e, roles, canEdit, done }) {
  const toast = useToast(); const cur = e.roles || [];
  const [role, setRole] = useState(cur[0]?.role_id || ''); const [bs, setBs] = useState(() => cur.filter((r) => r.branch_id).map((r) => r.branch_id));
  const sel = roles.find((r) => r.id === role);
  const save = async () => { try { await api(`/employees/${e.id}/roles`, { method: 'PUT', body: { assignments: [{ role_id: role, branch_ids: bs }] } }); toast('Role updated'); done(); } catch (x) { toast(x.message, true); } };
  return (<div><div className="small muted mb">Current: {[...new Set(cur.map((r) => r.role))].join(', ') || '–'}</div>
    {canEdit ? <><Field label="Application role"><select value={role} onChange={(x) => setRole(x.target.value)}>{roles.filter((r) => r.code !== 'owner').map((r) => <option key={r.id} value={r.id}>{r.name}{r.is_template ? ' (template)' : ' (custom)'}</option>)}</select></Field>
      {sel?.scope === 'branch' && <Field label="Applies to branches">{<div className="row wrap">{(e.branches || []).map((b) => <label key={b.id} className="row gap8" style={{ fontWeight: 500 }}><input type="checkbox" checked={bs.includes(b.id)} onChange={() => setBs((p) => p.includes(b.id) ? p.filter((x) => x !== b.id) : [...p, b.id])} />{b.name}</label>)}</div>}</Field>}
      {sel && <div className="mb"><div className="small muted mb">This role grants:</div><div className="row wrap gap8">{sel.permissions.map((p) => <Badge key={p}>{p}</Badge>)}</div></div>}
      <button className="btn brass" onClick={save}>Save role</button><div className="small muted mt8">You can only assign roles whose permissions you hold yourself.</div></> : <div className="small muted">You cannot change roles.</div>}</div>);
}
function Skills({ e, svcs, canEdit, done }) {
  const toast = useToast(); const [br, setBr] = useState(e.branches?.[0]?.id);
  const have = e.skills.filter((s) => s.branch_id === br).map((s) => s.service_id); const [sel, setSel] = useState(have);
  const offered = svcs.filter((s) => s.active && s.eligible_designations?.includes(e.job_designation) && s.branches?.some((b) => b.branch_id === br && b.active));
  const save = async () => { try { await api(`/employees/${e.id}/services`, { method: 'PUT', body: { branch_id: br, service_ids: sel } }); toast('Services saved'); done(); } catch (x) { toast(x.message, true); } };
  return (<div><Field label="Branch"><select value={br} onChange={(x) => { setBr(x.target.value); setSel(e.skills.filter((s) => s.branch_id === x.target.value).map((s) => s.service_id)); }}>{e.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></Field>
    <div className="perm">{offered.map((s) => <label key={s.id}><input type="checkbox" disabled={!canEdit} checked={sel.includes(s.id)} onChange={() => setSel((p) => p.includes(s.id) ? p.filter((x) => x !== s.id) : [...p, s.id])} />{s.name}</label>)}</div>
    {canEdit && <button className="btn brass mt" onClick={save}>Save services</button>}</div>);
}
function Shifts({ e, canEdit, done }) {
  const toast = useToast(); const [br, setBr] = useState(e.branches?.[0]?.id);
  const mk = (b) => Array.from({ length: 7 }, (_, d) => { const s = e.shifts.find((x) => x.branch_id === b && x.weekday === d); return { on: !!s, start: hhmm(s?.start_time) || '11:00', end: hhmm(s?.end_time) || '20:00', bs: hhmm(s?.break_start) || '14:00', be: hhmm(s?.break_end) || '15:00' }; });
  const [g, setG] = useState(mk(br)); const up = (d, p) => setG((x) => x.map((r, i) => i === d ? { ...r, ...p } : r));
  const save = async () => { try { await api(`/employees/${e.id}/shifts`, { method: 'PUT', body: { branch_id: br, shifts: g.map((r, d) => r.on && { weekday: d, start: r.start, end: r.end, break_start: r.bs || null, break_end: r.be || null }).filter(Boolean) } }); toast('Shifts saved'); done(); } catch (x) { toast(x.message, true); } };
  return (<div>{e.branches.length > 1 && <Field label="Branch"><select value={br} onChange={(x) => { setBr(x.target.value); setG(mk(x.target.value)); }}>{e.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></Field>}
    <div className="tscroll"><table><thead><tr><th>Day</th><th>Works</th><th>Start</th><th>End</th><th>Break</th></tr></thead><tbody>{g.map((r, d) => <tr key={d}><td>{DAYS[d]}</td><td><input type="checkbox" disabled={!canEdit} checked={r.on} onChange={(x) => up(d, { on: x.target.checked })} /></td>
      <td><input type="time" disabled={!canEdit || !r.on} value={r.start} onChange={(x) => up(d, { start: x.target.value })} /></td><td><input type="time" disabled={!canEdit || !r.on} value={r.end} onChange={(x) => up(d, { end: x.target.value })} /></td>
      <td><div className="row"><input type="time" disabled={!canEdit || !r.on} value={r.bs} onChange={(x) => up(d, { bs: x.target.value })} /><input type="time" disabled={!canEdit || !r.on} value={r.be} onChange={(x) => up(d, { be: x.target.value })} /></div></td></tr>)}</tbody></table></div>
    {canEdit && <button className="btn brass mt" onClick={save}>Save shifts</button>}</div>);
}
function TimeOff({ e, done }) {
  const { can } = useAuth(); const toast = useToast(); const confirm = useConfirm(); const [d, setD] = useState({ from: addDays(todayStr(), 3), to: addDays(todayStr(), 3), reason: 'Annual leave', kind: 'time_off' });
  const add = async (force) => {
    try {
      const body = { branch_id: e.branches[0].id, start_at: `${d.from}T00:00:00+05:00`, end_at: `${d.to}T23:59:00+05:00`, reason: d.reason, force };
      if (d.kind === 'block') await api(`/employees/${e.id}/overrides`, { method: 'POST', body: { ...body, kind: 'block' } }); else await api(`/employees/${e.id}/time-off`, { method: 'POST', body });
      toast('Saved'); done();
    } catch (x) { if (x.body?.code === 'HAS_BOOKINGS' && (await confirm(x.message + ' Continue anyway?', { title: 'Existing bookings', confirmLabel: 'Continue' }))) add(true); else toast(x.message, true); }
  };
  return (<div><h3 className="mb">Upcoming</h3>{[...e.time_off.map((t) => ({ ...t, k: 'Time off' })), ...e.overrides.map((o) => ({ ...o, k: o.kind === 'block' ? 'Blocked' : 'Extra hours', status: o.kind }))].length ? [...e.time_off.map((t) => ({ ...t, k: 'Time off' })), ...e.overrides.map((o) => ({ ...o, k: o.kind === 'block' ? 'Blocked' : 'Extra hours', status: o.kind }))].map((t) => <div key={t.id} className="row between small" style={{ padding: '4px 0' }}><span>{t.k}: {fmtDate(t.start_at)} – {fmtDate(t.end_at)} · {t.reason}</span><Badge s={t.status} /></div>) : <div className="muted small">Nothing scheduled.</div>}
    <h3 className="mt mb">{can('staff.schedule.manage') ? 'Add time off / block' : 'Request time off'}</h3>
    <div className="form2"><Field label="From"><input type="date" value={d.from} onChange={(x) => setD({ ...d, from: x.target.value })} /></Field><Field label="To"><input type="date" value={d.to} onChange={(x) => setD({ ...d, to: x.target.value })} /></Field></div>
    <Field label="Reason"><input value={d.reason} onChange={(x) => setD({ ...d, reason: x.target.value })} /></Field>
    {can('availability.override') && <Field label="Type"><select value={d.kind} onChange={(x) => setD({ ...d, kind: x.target.value })}><option value="time_off">Approved time off</option><option value="block">Block availability</option></select></Field>}
    <button className="btn brass" onClick={() => add(false)}>Save</button><div className="small muted mt8">Existing bookings in the period are flagged before saving.</div></div>);
}

// ================= roles & permissions
export function RolesPage() {
  const { me } = useAuth(); const toast = useToast(); const confirm = useConfirm(); const s = useLoad(() => api('/roles')); const perms = useLoad(() => api('/permissions')); const [edit, setEdit] = useState(null);
  const del = async (r) => { if (!(await confirm(`Delete the role “${r.name}”? People who have it will lose its permissions.`, { title: 'Delete role', confirmLabel: 'Delete', danger: true }))) return; try { await api(`/roles/${r.id}`, { method: 'DELETE' }); toast('Deleted'); s.reload(); } catch (e) { toast(e.message, true); } };
  return (<><PageHead title="Roles & permissions" sub={`Role templates plus custom roles (${me.tenant.features.custom_roles} custom role capability on the ${me.tenant.plan_name} plan)`}><button className="btn brass" onClick={() => setEdit({})}>Create custom role</button></PageHead>
    <Load s={s}>{(l) => <div className="grid g2">{l.map((r) => <div className="card" key={r.id}><div className="row between"><h3>{r.name}</h3><div className="row">{r.is_template ? <Badge s="info">template</Badge> : <Badge s="brass">custom</Badge>}<Badge>{r.scope}</Badge></div></div>
      <div className="small muted mt8">{r.users} user{r.users === 1 ? '' : 's'} · {r.permissions?.length || 0} permissions</div><div className="row wrap gap8 mt8" style={{ gap: 4 }}>{(r.permissions || []).map((p) => <span key={p} className="badge" style={{ fontSize: 11 }}>{p}</span>)}</div>
      {!r.is_template && <div className="row mt"><button className="btn sm ghost" onClick={() => setEdit(r)}>Edit</button><button className="btn sm danger" onClick={() => del(r)}>Delete</button></div>}</div>)}</div>}</Load>
    {edit && perms.data && <RoleForm role={edit} perms={perms.data} onClose={() => setEdit(null)} done={() => { setEdit(null); s.reload(); toast('Role saved'); }} />}</>);
}
function RoleForm({ role, perms, onClose, done }) {
  const toast = useToast(); const [name, setName] = useState(role.name || ''); const [scope, setScope] = useState(role.scope || 'branch'); const [sel, setSel] = useState(role.permissions || []);
  const mods = [...new Set(perms.map((p) => p.module))];
  const save = async () => { try { await api(role.id ? `/roles/${role.id}` : '/roles', { method: role.id ? 'PUT' : 'POST', body: { name, scope, permissions: sel } }); done(); } catch (e) { toast(e.message, true); } };
  return (<Modal title={role.id ? 'Edit role' : 'Custom role'} onClose={onClose} wide>
    <div className="form2"><Field label="Role name"><input value={name} onChange={(e) => setName(e.target.value)} /></Field><Field label="Scope"><select value={scope} disabled={!!role.id} onChange={(e) => setScope(e.target.value)}><option value="branch">Branch (assigned per branch)</option><option value="tenant">Whole salon</option></select></Field></div>
    <div className="small muted mb">Permissions you do not hold yourself are disabled: you can only grant what you have.</div>
    {mods.map((m) => <div key={m} className="mb"><div className="small" style={{ fontWeight: 700, textTransform: 'capitalize' }}>{m}</div><div className="perm">{perms.filter((p) => p.module === m).map((p) => <label key={p.permission_key} className={p.grantable ? '' : 'dis'} title={p.description}><input type="checkbox" disabled={!p.grantable} checked={sel.includes(p.permission_key)} onChange={() => setSel((x) => x.includes(p.permission_key) ? x.filter((k) => k !== p.permission_key) : [...x, p.permission_key])} />{p.permission_key}</label>)}</div></div>)}
    <button className="btn brass" disabled={!name || !sel.length} onClick={save}>Save role</button></Modal>);
}

// ================= shifts & time off overview
export function SchedulePage() {
  const { branchId, branches } = useBranch(); const toast = useToast(); const confirm = useConfirm(); const bid = branchId || branches[0]?.id; const [open, setOpen] = useState(null);
  const roster = useLoad(async () => { const l = (await api('/employees' + qs({ branch_id: bid, status: 'active' }))).filter((e) => PRO.includes(e.job_designation)); return Promise.all(l.map((e) => api(`/employees/${e.id}`))); }, [bid]);
  const off = useLoad(() => api('/time-off'));
  const decide = async (t, status, force) => { try { await api(`/time-off/${t.id}`, { method: 'PATCH', body: { status, force } }); toast('Updated'); off.reload(); } catch (e) { if (e.body?.code === 'HAS_BOOKINGS' && (await confirm(e.message + ' Approve anyway?', { title: 'Existing bookings', confirmLabel: 'Approve anyway' }))) decide(t, status, true); else toast(e.message, true); } };
  return (<><PageHead title="Shifts & time off" sub={branches.find((b) => b.id === bid)?.name} />
    <h2 className="mb">Weekly roster</h2><Load s={roster}>{(l) => <div className="card flat tscroll"><table><thead><tr><th>Professional</th>{DAYS.map((d) => <th key={d}>{d}</th>)}</tr></thead><tbody>{l.map((e) => <tr key={e.id} style={{ cursor: 'pointer' }} onClick={() => setOpen(e.id)}><td><b>{e.full_name}</b><div className="small muted">{e.job_designation}</div></td>{DAYS.map((_, d) => { const s = e.shifts.find((x) => x.branch_id === bid && x.weekday === d); return <td key={d} className="small">{s ? `${hhmm(s.start_time)}–${hhmm(s.end_time)}` : <span className="muted">off</span>}</td>; })}</tr>)}</tbody></table></div>}</Load>
    <h2 className="mt mb">Time-off requests</h2><Load s={off}>{(l) => l.length ? <div className="card flat tscroll"><table><thead><tr><th>Employee</th><th>Dates</th><th>Reason</th><th>Status</th><th /></tr></thead><tbody>{l.map((t) => <tr key={t.id}><td>{t.full_name}<div className="small muted">{t.job_designation}</div></td><td>{fmtDate(t.start_at)} – {fmtDate(t.end_at)}</td><td>{t.reason}</td><td><Badge s={t.status} /></td><td className="right">{t.status === 'pending' && <><button className="btn sm brass" onClick={() => decide(t, 'approved')}>Approve</button> <button className="btn sm ghost" onClick={() => decide(t, 'rejected')}>Reject</button></>}</td></tr>)}</tbody></table></div> : <div className="card"><Empty>No time-off requests.</Empty></div>}</Load>
    {open && <EmployeeModal id={open} onClose={() => setOpen(null)} changed={() => { roster.reload(); off.reload(); }} />}</>);
}

// ================= attendance
export function AttendancePage() {
  const { can, me } = useAuth(); const { branchId, branches } = useBranch(); const toast = useToast(); const bid = branchId || branches[0]?.id; const [date, setDate] = useState(todayStr());
  const sheet = useLoad(() => can('attendance.view') ? api('/attendance' + qs({ branch_id: bid, date })) : Promise.resolve([]), [bid, date]);
  const mine = useLoad(() => me.staff_id ? api('/attendance/me') : Promise.resolve([]));
  const rec = async (type, staff_id) => { try { await api('/attendance', { method: 'POST', body: { branch_id: bid, event_type: type, staff_id, source: staff_id ? 'manual' : 'device' } }); toast('Recorded'); sheet.reload(); mine.reload(); } catch (e) { toast(e.message, true); } };
  const last = mine.data?.[0];
  return (<><PageHead title="Attendance" sub="Device (kiosk) or manual check-in and check-out">{can('attendance.view') && <input type="date" style={{ width: 'auto' }} value={date} onChange={(e) => setDate(e.target.value)} />}</PageHead>
    {me.staff_id && <div className="card mb row between wrap"><div><b>My attendance</b><div className="small muted">{last ? `Last: ${last.event_type.replace('_', ' ')} at ${fmtDT(last.event_time)}` : 'No records yet'}</div></div>
      <div className="row"><button className="btn brass" disabled={last?.event_type === 'check_in'} onClick={() => rec('check_in')}>Check in</button><button className="btn ghost" disabled={last?.event_type !== 'check_in'} onClick={() => rec('check_out')}>Check out</button></div></div>}
    {can('attendance.view') && <Load s={sheet}>{(l) => <div className="card flat tscroll"><table><thead><tr><th>Employee</th><th>Shift start</th><th>In</th><th>Out</th><th>Late</th><th>Status</th><th /></tr></thead><tbody>{l.map((e) => <tr key={e.id}><td><b>{e.full_name}</b><div className="small muted">{e.job_designation}</div></td><td>{hhmm(e.shift_start || e.open_time) || '–'}</td><td>{e.first_in ? fmtTime(e.first_in) : '–'}</td><td>{e.last_out ? fmtTime(e.last_out) : '–'}</td><td>{e.late_min ? <Badge s="late">{e.late_min} min</Badge> : '–'}</td><td><Badge s={e.status} /></td>
      <td className="right">{can('attendance.record') && date === todayStr() && (e.status === 'absent' ? <button className="btn sm ghost" onClick={() => rec('check_in', e.id)}>Check in</button> : e.status === 'present' ? <button className="btn sm ghost" onClick={() => rec('check_out', e.id)}>Check out</button> : null)}</td></tr>)}</tbody></table></div>}</Load>}</>);
}

// ================= cleaning tasks
export function TasksPage() {
  const { can, me } = useAuth(); const { branchId, branches } = useBranch(); const toast = useToast(); const s = useLoad(() => api('/tasks' + qs({ branch_id: branchId })), [branchId]); const [add, setAdd] = useState(false);
  const toggle = async (t) => { try { await api(`/tasks/${t.id}`, { method: 'PATCH', body: { status: t.status === 'done' ? 'open' : 'done' } }); s.reload(); } catch (e) { toast(e.message, true); } };
  const daily = async () => { try { const r = await api('/tasks/daily', { method: 'POST', body: { branch_id: branchId || branches[0]?.id } }); toast(r.created ? `${r.created} tasks created for ${r.cleaners} cleaner(s)` : "Today's checklist already exists"); s.reload(); } catch (e) { toast(e.message, true); } };
  return (<><PageHead title="Cleaning tasks" sub="Daily sanitation and restocking checklist">{can('task.manage') && <><button className="btn ghost" onClick={daily}>Create today's checklist</button><button className="btn brass" onClick={() => setAdd(true)}>Assign task</button></>}</PageHead>
    <Load s={s}>{(l) => l.length ? <div className="card flat tscroll"><table><thead><tr><th>Due</th><th>Task</th><th>Branch</th><th>Assigned to</th><th>Status</th><th /></tr></thead><tbody>{l.map((t) => <tr key={t.id}><td>{fmtDT(t.due_at)}</td><td><b>{t.title}</b></td><td>{t.branch}</td><td>{t.assignee}</td><td><Badge s={t.status} /></td><td className="right"><button className="btn sm ghost" onClick={() => toggle(t)}>{t.status === 'done' ? 'Reopen' : 'Mark done'}</button></td></tr>)}</tbody></table></div> : <div className="card"><Empty>No tasks.</Empty></div>}</Load>
    {add && <TaskForm bid={branchId || branches[0]?.id} onClose={() => setAdd(false)} done={() => { setAdd(false); s.reload(); }} />}</>);
}
function TaskForm({ bid, onClose, done }) {
  const toast = useToast(); const emp = useLoad(() => api('/employees' + qs({ branch_id: bid, designation: 'Cleaner', status: 'active' })));
  const [f, setF] = useState({ assigned_to: '', title: '', due: new Date(Date.now() + 5 * 3600e3 + 3600e3).toISOString().slice(0, 16) });
  const save = async () => { try { await api('/tasks', { method: 'POST', body: { branch_id: bid, assigned_to: f.assigned_to, title: f.title, due_at: f.due + ':00+05:00' } }); done(); } catch (e) { toast(e.message, true); } };
  return (<Modal title="Assign cleaning task" onClose={onClose}><Field label="Cleaner"><select value={f.assigned_to} onChange={(e) => setF({ ...f, assigned_to: e.target.value })}><option value="">Select…</option>{(emp.data || []).map((e) => <option key={e.id} value={e.id}>{e.full_name}</option>)}</select></Field>
    <Field label="Task"><input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field><Field label="Due"><input type="datetime-local" value={f.due} onChange={(e) => setF({ ...f, due: e.target.value })} /></Field><button className="btn brass" disabled={!f.assigned_to || f.title.length < 3} onClick={save}>Assign</button></Modal>);
}
