import { useState, useContext, createContext, useEffect } from 'react';
import { api, session, qs } from '../api';
import { useAuth, go } from '../App.jsx';
import { Shell, Notifications } from './Customer.jsx';
import { BookingWizard } from './Public.jsx';
import { ServicesPage, EmployeesPage, RolesPage, SchedulePage, AttendancePage, TasksPage } from './StaffOps.jsx';
import { FrontDesk, MyDay, MyTasks } from './Roles.jsx';
import { ReportsPage, ReviewsPage, BranchesPage, SubscriptionPage, AuditPage, MembershipsPage } from './StaffMore.jsx';
import { Load, useLoad, pkr, fmtDT, fmtTime, fmtDate, Badge, Modal, Stat, Bars, PageHead, Field, useToast, Empty, addDays, todayStr } from '../ui.jsx';

export const BranchCtx = createContext({ branchId: '', branches: [] });
export const useBranch = () => useContext(BranchCtx);

export function StaffApp({ path }) {
  const { me, can } = useAuth();
  const branches = me.is_owner ? me.all_branches : (me.my_branches || []);
  const [branchId, setBranchId] = useState(branches.length === 1 ? branches[0].id : (me.is_owner ? '' : branches[0]?.id || ''));
  const bookingsView = can('booking.view') || can('booking.view.own');
  const ownOnly = !can('booking.view') && can('booking.view.own');        // barber / stylist
  const cleaner = !bookingsView && can('task.view.own');                  // cleaner
  const desk = can('booking.view') && can('booking.status.update') && !can('report.view'); // receptionist
  const personal = ownOnly || cleaner;
  const nav = personal ? [['', [
    ownOnly && ['/app/myday', 'My day'], ownOnly && ['/app/calendar', 'My calendar'], cleaner && ['/app/tasks', 'My tasks'],
    can('attendance.own') && ['/app/attendance', 'Attendance'], ['/app/notifications', 'Notifications']].filter(Boolean)]] : [
    ['Operations', [
      can('booking.status.update') && can('booking.view') && ['/app/frontdesk', 'Front desk'],
      can('booking.view') && ['/app/dashboard', 'Dashboard'], bookingsView && ['/app/calendar', 'Calendar'], bookingsView && ['/app/bookings', 'Bookings'],
      (can('booking.create') || can('booking.walkin')) && ['/app/new', 'New booking / walk-in'],
      can('customer.view') && ['/app/customers', 'Customers'], (can('task.view.own') || can('task.manage')) && ['/app/tasks', 'Cleaning tasks'],
      (can('attendance.view') || can('attendance.own')) && ['/app/attendance', 'Attendance']].filter(Boolean)],
    ['Salon', [can('service.view') && ['/app/services', 'Services'], can('membership.view') && ['/app/memberships', 'Memberships'], can('review.view') && ['/app/reviews', 'Reviews'], can('branch.view') && ['/app/branches', 'Branches & policies']].filter(Boolean)],
    ['People', [can('staff.view') && ['/app/employees', 'Employees'], can('staff.role.assign') && ['/app/roles', 'Roles & permissions'], can('staff.schedule.manage') && ['/app/schedule', 'Shifts & time off']].filter(Boolean)],
    ['Insights', [can('report.view') && ['/app/reports', 'Reports'], can('subscription.view') && ['/app/subscription', 'Plan & billing'], can('audit.view') && ['/app/audit', 'Audit log']].filter(Boolean)],
    ['', [['/app/notifications', 'Notifications']]],
  ].filter(([, i]) => i.length);
  const home = ownOnly ? '/app/myday' : cleaner ? '/app/tasks' : desk ? '/app/frontdesk' : can('booking.view') ? '/app/dashboard' : '/app/notifications';
  const allowed = new Set(nav.flatMap(([, i]) => i.map(([x]) => x)));
  const p0 = path === '/app' ? home : path;
  const p = personal && !allowed.has(p0) ? home : p0;
  const pages = { '/app/myday': MyDay, '/app/frontdesk': FrontDesk, '/app/dashboard': Dashboard, '/app/calendar': CalendarPage, '/app/bookings': BookingsPage, '/app/new': NewBooking, '/app/customers': CustomersPage, '/app/services': ServicesPage, '/app/employees': EmployeesPage, '/app/roles': RolesPage, '/app/schedule': SchedulePage,
    '/app/attendance': AttendancePage, '/app/tasks': cleaner ? MyTasks : TasksPage, '/app/reports': ReportsPage, '/app/reviews': ReviewsPage, '/app/branches': BranchesPage, '/app/subscription': SubscriptionPage, '/app/audit': AuditPage, '/app/memberships': MembershipsPage, '/app/notifications': Notifications };
  const Page = pages[p] || (personal ? (ownOnly ? MyDay : MyTasks) : desk ? FrontDesk : Dashboard);
  const role = me.is_owner ? 'Owner' : me.designation || 'Staff';
  return (
    <BranchCtx.Provider value={{ branchId, setBranchId, branches }}>
      <Shell nav={nav} path={p} sub={`${me.tenant.name} · ${role} · ${me.tenant.plan_name}`}>
        {branches.length > 1 && !personal && <div className="row mb"><span className="small muted">Branch</span>
          <select style={{ width: 'auto' }} value={branchId} onChange={(e) => setBranchId(e.target.value)}>{me.is_owner || can('report.view') ? <option value="">All branches</option> : null}{branches.map((b) => <option key={b.id} value={b.id}>{b.branch_code} · {b.name}</option>)}</select></div>}
        <Page key={p + branchId} />
      </Shell>
    </BranchCtx.Provider>
  );
}

// ---------------- dashboard
function Dashboard() {
  const { can, me } = useAuth(); const { branchId } = useBranch();
  const full = can('booking.view');
  const s = useLoad(() => full ? api('/dashboard' + qs({ branch_id: branchId })) : api('/bookings' + qs({ date: todayStr() })), [branchId]);
  return (<><PageHead title={`Good day, ${me.user.full_name.split(' ')[0]}`} sub={fmtDate(new Date(), { weekday: 'long', day: 'numeric', month: 'long' })} />
    <Load s={s}>{(d) => full ? (<>
      <div className="grid g4 mb"><Stat label="Bookings today" value={d.kpi.total} sub={`${d.kpi.completed} done · ${d.kpi.upcoming} upcoming`} /><Stat label="In service now" value={d.kpi.in_service} /><Stat label="Revenue today" value={pkr(d.revenue_pkr)} /><Stat label="Staff present" value={d.staff_present} sub={`${d.tasks.done}/${Number(d.tasks.done) + Number(d.tasks.open)} cleaning tasks done`} /></div>
      <div className="grid g2">
        <div className="card"><h3 className="mb">Up next</h3>{d.next.length ? d.next.map((b) => <div key={b.id} className="row between" style={{ padding: '8px 0', borderBottom: '1px solid var(--line)' }}><div><b>{fmtTime(b.start_at)}</b> {b.customer}<div className="small muted">{b.services} · {b.professional}</div></div><Badge s={b.status} /></div>) : <Empty>No more appointments today.</Empty>}</div>
        <div className="card"><h3 className="mb">Bookings, last 7 days</h3><Bars data={d.week} k="bookings" label={(x) => x.day ? fmtDate(x.day) : ''} /></div></div></>) : (
      <div className="card"><h3 className="mb">My appointments today</h3>{d.length ? d.map((b) => <div key={b.id} className="row between" style={{ padding: '8px 0', borderBottom: '1px solid var(--line)' }}><div><b>{fmtTime(b.start_at)}</b> {b.customer_name}<div className="small muted">{b.services}</div></div><Badge s={b.status} /></div>) : <Empty>No appointments today.</Empty>}</div>)}</Load></>);
}

// ---------------- booking modal with status actions
export function BookingModal({ id, onClose, changed }) {
  const { can } = useAuth(); const toast = useToast(); const s = useLoad(() => api(`/bookings/${id}`), [id]); const deskRole = can('booking.view');
  const [pm, setPm] = useState('cash'); const [resch, setResch] = useState(false);
  const run = async (fn, msg) => { try { await fn(); toast(msg); s.reload(); changed?.(); } catch (e) { toast(e.message, true); } };
  const st = (status, extra = {}) => run(() => api(`/bookings/${id}/status`, { method: 'PATCH', body: { status, ...extra } }), 'Status updated');
  return (<Modal title="Booking" onClose={onClose} wide><Load s={s}>{(b) => (<>
    <div className="row between wrap"><div><h2>{b.customer_name}</h2><div className="muted small">{b.customer_phone ? b.customer_phone + ' · ' : ''}{b.branch_name}</div></div><Badge s={b.status} /></div>
    <div className="grid g2 mt"><div><div className="small muted">When</div><b>{fmtDT(b.start_at)} – {fmtTime(b.end_at)}</b></div><div><div className="small muted">Professional</div><b>{b.professional_name}</b></div></div>
    <div className="mt"><div className="small muted">Services</div>{b.items.map((i, k) => <div key={k} className="row between"><span>{i.name} <span className="small muted">{i.duration_snapshot} min</span></span>{!b.masked && <span>{pkr(i.price_snapshot)}</span>}</div>)}
      {b.notes && <div className="small muted mt8">Note: {b.notes}</div>}
      {!b.masked && <>{b.discount_pkr > 0 && <div className="row between muted"><span>Membership discount</span><span>- {pkr(b.discount_pkr)}</span></div>}
      <div className="row between mt8"><b>Total</b><b>{pkr(b.total_pkr)}</b></div><div className="row between small"><span>Paid</span><span>{pkr(b.paid_pkr)}</span></div><div className="row between small"><span>Balance due</span><b>{pkr(b.balance_due_pkr)}</b></div></>}</div>
    <div className="row wrap mt">
      {b.status === 'pending_payment' && can('payment.record') && <button className="btn sm brass" onClick={() => run(() => api(`/bookings/${id}/payments`, { method: 'POST', body: { amount_pkr: Math.round(b.total_pkr * (b.policy?.advance_percent || 0) / 100), method: 'cash', kind: 'advance' } }), 'Advance recorded')}>Record advance</button>}
      {deskRole && ['requested', 'pending_payment'].includes(b.status) && can('booking.status.update') && <button className="btn sm" onClick={() => st('confirmed')}>Confirm</button>}
      {b.status === 'confirmed' && deskRole && can('booking.status.update') && <><button className="btn sm brass" onClick={() => st('checked_in')}>Customer arrived</button><button className="btn sm ghost" onClick={() => st('no_show')}>No-show</button></>}
      {b.status === 'checked_in' && can('booking.status.update') && <button className="btn sm brass" onClick={() => st('in_service')}>Start cutting</button>}
      {b.status === 'in_service' && can('booking.status.update') && <>{b.balance_due_pkr > 0 && can('payment.record') && <select style={{ width: 'auto' }} value={pm} onChange={(e) => setPm(e.target.value)}>{['cash', 'card', 'bank_transfer', 'online_gateway'].map((m) => <option key={m} value={m}>{m.replace('_', ' ')}</option>)}</select>}<button className="btn sm brass" onClick={() => st('completed', b.balance_due_pkr > 0 && can('payment.record') ? { payment_method: pm } : {})}>{b.masked ? 'Complete service' : 'Complete & checkout'}</button></>}
      {b.status === 'completed' && b.balance_due_pkr > 0 && can('payment.record') && <><select style={{ width: 'auto' }} value={pm} onChange={(e) => setPm(e.target.value)}>{['cash', 'card', 'bank_transfer', 'online_gateway'].map((m) => <option key={m} value={m}>{m.replace('_', ' ')}</option>)}</select><button className="btn sm brass" onClick={() => run(() => api(`/bookings/${id}/payments`, { method: 'POST', body: { amount_pkr: b.balance_due_pkr, method: pm, kind: 'balance' } }), 'Payment recorded')}>Collect {pkr(b.balance_due_pkr)}</button></>}
      {['pending_payment', 'confirmed', 'checked_in'].includes(b.status) && can('booking.reschedule') && <button className="btn sm ghost" onClick={() => setResch(true)}>Reschedule</button>}
      {['pending_payment', 'confirmed', 'checked_in'].includes(b.status) && can('booking.cancel') && <button className="btn sm danger" onClick={() => run(() => api(`/bookings/${id}/cancel`, { method: 'POST', body: { reason: 'Cancelled by staff' } }), 'Booking cancelled')}>Cancel</button>}
      {b.invoice && <Badge s="ok">{b.invoice.invoice_no}</Badge>}
    </div>
    {resch && <Resched b={b} done={() => { setResch(false); s.reload(); changed?.(); }} />}
    {deskRole && <div className="grid g2 mt"><div><h3 className="mb">History</h3>{b.history.map((h, i) => <div key={i} className="small" style={{ padding: '3px 0' }}><Badge s={h.to_status} /> <span className="muted">{fmtDT(h.changed_at)} {h.changed_by ? '· ' + h.changed_by : ''}</span>{h.note && <div className="muted">{h.note}</div>}</div>)}</div>
      <div><h3 className="mb">Payments</h3>{b.payments.length ? b.payments.map((p) => <div key={p.id} className="row between small" style={{ padding: '3px 0' }}><span>{p.kind} · {p.method.replace('_', ' ')} <Badge s={p.status} /></span><span>{pkr(p.amount_pkr)}</span></div>) : <div className="muted small">No payments yet.</div>}</div></div>}</>)}</Load></Modal>);
}
function Resched({ b, done }) {
  const toast = useToast(); const [date, setDate] = useState(todayStr());
  const d = useLoad(() => api('/public/availability' + qs({ branch_id: b.branch_id, service_ids: b.items.map((i) => i.service_id).join(','), date })), [date]);
  const move = async (s) => { try { await api(`/bookings/${b.id}/reschedule`, { method: 'POST', body: { start: s.start, professional_id: s.professional_ids.includes(b.professional_id) ? b.professional_id : null } }); toast('Rescheduled'); done(); } catch (e) { toast(e.message, true); } };
  return (<div className="card mt"><Field label="New date"><input type="date" min={todayStr()} value={date} onChange={(e) => setDate(e.target.value)} /></Field><Load s={d}>{(a) => a.slots.length ? <div className="slots">{a.slots.map((s) => <button key={s.start} className="slot" onClick={() => move(s)}>{s.time}</button>)}</div> : <Empty>No free slots.</Empty>}</Load></div>);
}

// ---------------- calendar (day view, one column per professional)
const H0 = 10, H1 = 22, PX = 1.05;
function CalendarPage() {
  const { branchId, branches } = useBranch(); const { can } = useAuth();
  const [date, setDate] = useState(todayStr()); const [open, setOpen] = useState(null);
  const bid = branchId || branches[0]?.id;
  const s = useLoad(async () => {
    const bk = await api('/bookings' + qs({ branch_id: bid, date, limit: 200 }));
    let pros = [];
    if (can('staff.view')) pros = (await api('/employees' + qs({ branch_id: bid, status: 'active' }))).filter((e) => ['Barber', 'Hair Stylist', 'Spa Therapist'].includes(e.job_designation)).map((e) => ({ id: e.id, name: e.full_name, role: e.job_designation }));
    else pros = [...new Map(bk.map((b) => [b.professional_id, { id: b.professional_id, name: b.professional_name, role: b.professional_role }])).values()];
    return { bk, pros };
  }, [bid, date]);
  const mins = (t) => { const d = new Date(new Date(t).getTime() + 5 * 3600e3); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
  return (<><PageHead title="Calendar" sub={branches.find((b) => b.id === bid)?.name}>
    <button className="btn ghost sm" onClick={() => setDate(addDays(date, -1))}>‹</button><input type="date" style={{ width: 'auto' }} value={date} onChange={(e) => setDate(e.target.value)} /><button className="btn ghost sm" onClick={() => setDate(addDays(date, 1))}>›</button><button className="btn ghost sm" onClick={() => setDate(todayStr())}>Today</button></PageHead>
    <Load s={s}>{({ bk, pros }) => (<div className="cal" style={{ gridTemplateColumns: `56px repeat(${pros.length || 1}, minmax(150px,1fr))` }}>
      <div className="hd" style={{ borderLeft: 0 }} />{pros.map((p) => <div className="hd" key={p.id}>{p.name}<div className="small muted" style={{ fontWeight: 500 }}>{p.role}</div></div>)}
      <div className="col" style={{ borderLeft: 0, height: (H1 - H0) * 60 * PX }}>{Array.from({ length: H1 - H0 }, (_, i) => <div key={i} className="tm" style={{ height: 60 * PX, boxSizing: 'border-box' }}>{String(H0 + i).padStart(2, '0')}:00</div>)}</div>
      {pros.map((p) => (<div className="col" key={p.id} style={{ height: (H1 - H0) * 60 * PX }}>
        {Array.from({ length: H1 - H0 }, (_, i) => <div key={i} style={{ height: 60 * PX, borderBottom: '1px solid #f0eadc', boxSizing: 'border-box' }} />)}
        {bk.filter((b) => b.professional_id === p.id && !['rejected'].includes(b.status)).map((b) => (<div key={b.id} className={'ev s-' + b.status} onClick={() => setOpen(b.id)} style={{ top: (mins(b.start_at) - H0 * 60) * PX, height: Math.max(22, (mins(b.end_at) - mins(b.start_at)) * PX - 2) }}>
          <b>{fmtTime(b.start_at)}</b> {b.customer_name}<div className="muted">{b.services}</div></div>))}</div>))}
    </div>)}</Load>
    {open && <BookingModal id={open} onClose={() => setOpen(null)} changed={s.reload} />}</>);
}

// ---------------- bookings list
function BookingsPage() {
  const { branchId } = useBranch(); const [f, setF] = useState({ date: '', status: '', q: '' }); const [open, setOpen] = useState(null);
  const s = useLoad(() => api('/bookings' + qs({ branch_id: branchId, date: f.date, status: f.status, q: f.q, limit: 100, order: f.date ? 'asc' : 'desc' })), [branchId, f.date, f.status, f.q]);
  return (<><PageHead title="Bookings" />
    <div className="row wrap mb"><input type="date" style={{ width: 'auto' }} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} />
      <select style={{ width: 'auto' }} value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}><option value="">All statuses</option>{['pending_payment', 'confirmed', 'checked_in', 'in_service', 'completed', 'cancelled', 'no_show'].map((x) => <option key={x} value={x}>{x.replace('_', ' ')}</option>)}</select>
      <input style={{ maxWidth: 240 }} placeholder="Search name or phone" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} /><button className="btn ghost sm" onClick={() => setF({ date: '', status: '', q: '' })}>Clear</button></div>
    <Load s={s}>{(l) => <div className="card flat tscroll"><table><thead><tr><th>When</th><th>Customer</th><th>Services</th><th>Professional</th><th>Branch</th><th>Source</th><th>Total</th><th>Status</th></tr></thead><tbody>
      {l.map((b) => <tr key={b.id} style={{ cursor: 'pointer' }} onClick={() => setOpen(b.id)}><td>{fmtDT(b.start_at)}</td><td>{b.customer_name}</td><td>{b.services}</td><td>{b.professional_name}</td><td>{b.branch_code}</td><td>{b.source.replace('_', ' ')}</td><td>{pkr(b.total_pkr)}</td><td><Badge s={b.status} /></td></tr>)}</tbody></table>{!l.length && <Empty>No bookings match.</Empty>}</div>}</Load>
    {open && <BookingModal id={open} onClose={() => setOpen(null)} changed={s.reload} />}</>);
}

function NewBooking() {
  const { branchId } = useBranch();
  return (<><PageHead title="New booking / walk-in" sub="Phone, walk-in or admin booking at the desk" /><BookingWizard slug={session.tenant()} mode="staff" defaultBranch={branchId} onDone={() => go('/app/bookings')} /></>);
}

function CustomersPage() {
  const [q, setQ] = useState(''); const [open, setOpen] = useState(null); const { can } = useAuth(); const [add, setAdd] = useState(false);
  const s = useLoad(() => api('/customers' + qs({ q, limit: 60 })), [q]);
  return (<><PageHead title="Customers">{can('customer.manage') && <button className="btn brass" onClick={() => setAdd(true)}>Add customer</button>}</PageHead>
    <input style={{ maxWidth: 320 }} className="mb" placeholder="Search name or phone" value={q} onChange={(e) => setQ(e.target.value)} />
    <Load s={s}>{(d) => <div className="card flat tscroll"><table><thead><tr><th>Name</th><th>Phone</th><th>Visits</th><th>Last visit</th><th>Membership</th></tr></thead><tbody>
      {d.rows.map((c) => <tr key={c.id} style={{ cursor: 'pointer' }} onClick={() => setOpen(c.id)}><td>{c.full_name} {c.has_account && <Badge s="info">app</Badge>}</td><td>{c.phone}</td><td>{c.visits}</td><td>{c.last_visit ? fmtDate(c.last_visit) : '–'}</td><td>{c.membership || '–'}</td></tr>)}</tbody></table><div className="small muted" style={{ padding: 10 }}>{d.total} customers</div></div>}</Load>
    {open && <CustomerModal id={open} onClose={() => setOpen(null)} />}{add && <AddCustomer onClose={() => setAdd(false)} done={() => { setAdd(false); s.reload(); }} />}</>);
}
function CustomerModal({ id, onClose }) {
  const { can } = useAuth(); const toast = useToast(); const s = useLoad(() => api(`/customers/${id}`), [id]); const pk = useLoad(() => can('membership.sell') ? api('/packages') : Promise.resolve([]));
  const sell = async (pid) => { try { await api(`/customers/${id}/memberships`, { method: 'POST', body: { package_id: pid } }); toast('Membership sold'); s.reload(); } catch (e) { toast(e.message, true); } };
  return (<Modal title="Customer" onClose={onClose} wide><Load s={s}>{(c) => (<><h2>{c.full_name}</h2><div className="muted small">{c.phone} {c.email && '· ' + c.email}</div>
    <div className="grid g3 mt"><Stat label="Visits" value={c.stats.visits} /><Stat label="No-shows" value={c.stats.no_shows} /><Stat label="Spent" value={pkr(c.stats.spent)} /></div>
    <h3 className="mt mb">Memberships</h3>{c.memberships.length ? c.memberships.map((m) => <div key={m.id} className="row between small" style={{ padding: '4px 0' }}><span>{m.name} · until {fmtDate(m.ends_on)}{m.remaining_usage != null ? ` · ${m.remaining_usage} left` : ''}</span><Badge s={m.status} /></div>) : <div className="small muted">None.</div>}
    {can('membership.sell') && <div className="row wrap mt8">{(pk.data || []).filter((p) => p.active).map((p) => <button key={p.id} className="btn sm ghost" onClick={() => sell(p.id)}>Sell {p.name}</button>)}</div>}
    <h3 className="mt mb">Recent bookings</h3><div className="tscroll"><table><tbody>{c.bookings.slice(0, 10).map((b) => <tr key={b.id}><td>{fmtDT(b.start_at)}</td><td>{b.services}</td><td>{b.professional}</td><td>{pkr(b.total_pkr)}</td><td><Badge s={b.status} /></td></tr>)}</tbody></table></div></>)}</Load></Modal>);
}
function AddCustomer({ onClose, done }) {
  const [f, setF] = useState({ full_name: '', phone: '', email: '' }); const toast = useToast();
  const save = async () => { try { await api('/customers', { method: 'POST', body: { ...f, email: f.email || undefined } }); done(); } catch (e) { toast(e.message, true); } };
  return (<Modal title="Add customer" onClose={onClose}>{['full_name', 'phone', 'email'].map((k) => <Field key={k} label={k.replace('_', ' ')}><input value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></Field>)}<button className="btn brass" onClick={save}>Save</button></Modal>);
}
