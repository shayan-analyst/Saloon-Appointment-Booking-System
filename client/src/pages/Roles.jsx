// Role-focused home screens: Front desk (receptionist), My day (barber / stylist), My tasks (cleaner)
import { useState, useEffect } from 'react';
import { api, qs } from '../api';
import { useAuth, go } from '../App.jsx';
import { useBranch, BookingModal } from './StaffShell.jsx';
import { Load, useLoad, pkr, fmtTime, fmtDate, fmtDT, Badge, Stat, PageHead, useToast, Empty, addDays, todayStr } from '../ui.jsx';

// Re-runs a reload function on an interval and when the tab regains focus, so arrivals show up without a refresh
export function usePoll(reload, ms = 10000) {
  useEffect(() => {
    const t = setInterval(() => { if (!document.hidden) reload(); }, ms);
    const f = () => !document.hidden && reload();
    document.addEventListener('visibilitychange', f);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', f); };
  }, [reload, ms]);
}
const due = (b) => Math.max(0, Number(b.total_pkr || 0) - Number(b.paid_pkr || 0));

function useStatus(s) {
  const toast = useToast();
  return async (b, status, msg, extra = {}) => {
    try { await api(`/bookings/${b.id}/status`, { method: 'PATCH', body: { status, ...extra } }); toast(msg || 'Updated'); s.reload(); } catch (e) { toast(e.message, true); }
  };
}

// ---------------------------------------------------------------- receptionist
export function FrontDesk() {
  const { can, me } = useAuth(); const { branchId, branches } = useBranch();
  const [q, setQ] = useState(''); const [open, setOpen] = useState(null);
  const s = useLoad(() => api('/bookings' + qs({ branch_id: branchId, date: todayStr(), limit: 200 })), [branchId]);
  const set = useStatus(s);
  usePoll(s.reload, 10000);
  const match = (b) => !q || (b.customer_name + ' ' + (b.customer_phone || '')).toLowerCase().includes(q.toLowerCase());
  return (<><PageHead title="Front desk" sub={`${fmtDate(new Date(), { weekday: 'long', day: 'numeric', month: 'long' })} · ${branchId ? branches.find((b) => b.id === branchId)?.name : branches.length > 1 ? 'all branches' : branches[0]?.name || me.tenant.name}`}>
    <input style={{ width: 220 }} placeholder="Search name or phone" value={q} onChange={(e) => setQ(e.target.value)} />
    {(can('booking.walkin') || can('booking.create')) && <button className="btn brass" onClick={() => go('/app/new')}>+ New booking / walk-in</button>}</PageHead>
    <Load s={s}>{(all) => {
      const l = all.filter(match); const g = (st) => l.filter((b) => st.includes(b.status));
      const cols = [
        ['Expected', g(['requested', 'pending_payment', 'confirmed']), 'Customer not here yet'],
        ['Arrived · waiting', g(['checked_in']), 'Barber has been notified'],
        ['In service', g(['in_service']), ''],
        ['Done today', g(['completed']), ''],
      ];
      const toCollect = all.filter((b) => ['completed', 'in_service', 'checked_in'].includes(b.status)).reduce((a, b) => a + due(b), 0);
      return (<>
        <div className="grid g4 mb"><Stat label="Expected" value={cols[0][1].length} /><Stat label="Waiting" value={cols[1][1].length} /><Stat label="In service" value={cols[2][1].length} /><Stat label="Payments to collect" value={pkr(toCollect)} sub={`${cols[3][1].length} completed today`} /></div>
        <div className="queue">{cols.map(([t, items, hint]) => (
          <div key={t} className="qcol"><div className="qh"><b>{t}</b><span className="qn">{items.length}</span></div>{hint && <div className="small muted" style={{ margin: '-4px 0 8px' }}>{hint}</div>}
            {items.length ? items.map((b) => (
              <div key={b.id} className={'qcard s-' + b.status} onClick={() => setOpen(b.id)}>
                <div className="row between"><b>{fmtTime(b.start_at)}</b><Badge s={b.status} /></div>
                <div style={{ fontWeight: 700, marginTop: 4 }}>{b.customer_name}</div>
                <div className="small muted">{b.customer_phone}</div>
                <div className="small mt8">{b.services}</div>
                <div className="small muted">with {b.professional_name}{b.branch_code && branches.length > 1 ? ` · ${b.branch_code}` : ''}</div>
                {b.status === 'pending_payment' && <div className="small" style={{ color: 'var(--warn)', marginTop: 4 }}>Waiting for advance payment</div>}
                {due(b) > 0 && ['checked_in', 'in_service', 'completed'].includes(b.status) && <div className="small" style={{ color: 'var(--warn)', fontWeight: 700, marginTop: 4 }}>Balance {pkr(due(b))}</div>}
                <div className="row wrap mt8" onClick={(e) => e.stopPropagation()}>
                  {b.status === 'confirmed' && can('booking.status.update') && <><button className="btn sm brass" onClick={() => set(b, 'checked_in', `${b.customer_name} marked as arrived. ${b.professional_name} was notified.`)}>Customer arrived</button><button className="btn sm ghost" onClick={() => set(b, 'no_show', 'Marked as no-show')}>No-show</button></>}
                  {b.status === 'pending_payment' && can('payment.record') && <button className="btn sm ghost" onClick={() => setOpen(b.id)}>Record advance</button>}
                  {b.status === 'completed' && due(b) > 0 && can('payment.record') && <button className="btn sm brass" onClick={() => setOpen(b.id)}>Collect {pkr(due(b))}</button>}
                </div>
              </div>)) : <div className="small muted" style={{ padding: '10px 2px' }}>Nobody here.</div>}</div>))}</div></>);
    }}</Load>
    {open && <BookingModal id={open} onClose={() => setOpen(null)} changed={s.reload} />}</>);
}

// ---------------------------------------------------------------- barber / stylist
export function MyDay() {
  const { me } = useAuth(); const [open, setOpen] = useState(null);
  const from = todayStr(); const to = addDays(from, 6);
  const s = useLoad(() => api('/bookings' + qs({ from, to, limit: 100, status: 'confirmed,pending_payment,checked_in,in_service,completed' })), []);
  const set = useStatus(s);
  usePoll(s.reload, 8000);
  return (<><PageHead title={`Hello, ${me.user.full_name.split(' ')[0]}`} sub="Your customers and services for today">{me.designation && <Badge s="brass">{me.designation}</Badge>}</PageHead>
    <Load s={s}>{(all) => {
      const today = all.filter((b) => b.start_at && fmtDate(b.start_at, { day: '2-digit', month: '2-digit', year: 'numeric' }) === fmtDate(new Date(), { day: '2-digit', month: '2-digit', year: 'numeric' }));
      const later = all.filter((b) => !today.includes(b));
      const waiting = today.filter((b) => b.status === 'checked_in'); const done = today.filter((b) => b.status === 'completed').length;
      const card = (b, big) => (
        <div key={b.id} className={'qcard s-' + b.status + (b.status === 'checked_in' ? ' pulse' : '')} onClick={() => setOpen(b.id)}>
          <div className="row between"><b style={{ fontSize: big ? 18 : 15 }}>{fmtTime(b.start_at)} – {fmtTime(b.end_at)}</b><Badge s={b.status === 'checked_in' ? 'warn' : b.status}>{b.status === 'checked_in' ? 'Arrived' : b.status.replace('_', ' ')}</Badge></div>
          <div style={{ fontWeight: 700, fontSize: big ? 17 : 15, marginTop: 4 }}>{b.customer_name}</div>
          <div className="small">{b.services}</div>
          {b.notes && <div className="small muted">“{b.notes}”</div>}
          {!big && <div className="small muted">{fmtDate(b.start_at)}</div>}
          <div className="row wrap mt8" onClick={(e) => e.stopPropagation()}>
            {b.status === 'checked_in' && <button className="btn brass" onClick={() => set(b, 'in_service', 'Service started')}>Start cutting</button>}
            {b.status === 'in_service' && <button className="btn" onClick={() => set(b, 'completed', 'Service completed. The front desk will collect payment.')}>Complete service</button>}
            {['confirmed', 'pending_payment'].includes(b.status) && big && <span className="small muted">Waiting for customer to arrive at the front desk</span>}
            {b.status === 'completed' && <span className="small muted">Done · {fmtTime(b.end_at)}</span>}
          </div>
        </div>);
      return (<>
        {waiting.length > 0 && <div className="alert mb"><b>{waiting.length === 1 ? `${waiting[0].customer_name} has arrived` : `${waiting.length} customers have arrived`}</b> — tap “Start cutting” when you begin.</div>}
        <div className="grid g4 mb"><Stat label="Today" value={today.length} sub={`${done} completed`} /><Stat label="Waiting now" value={waiting.length} /><Stat label="In service" value={today.filter((b) => b.status === 'in_service').length} /><Stat label="Next 6 days" value={later.length} /></div>
        <h2 className="mb">Today</h2>
        {today.length ? <div className="grid g3 mb">{today.map((b) => card(b, true))}</div> : <div className="card mb"><Empty>No appointments today. Enjoy the break!</Empty></div>}
        {later.length > 0 && <><h2 className="mb">Coming up</h2><div className="grid g3">{later.slice(0, 18).map((b) => card(b, false))}</div></>}</>);
    }}</Load>
    {open && <BookingModal id={open} onClose={() => setOpen(null)} changed={s.reload} />}</>);
}

// ---------------------------------------------------------------- cleaner
export function MyTasks() {
  const { me } = useAuth(); const toast = useToast();
  const s = useLoad(() => api('/tasks'), []);
  usePoll(s.reload, 20000);
  const toggle = async (t) => { try { await api(`/tasks/${t.id}`, { method: 'PATCH', body: { status: t.status === 'done' ? 'open' : 'done' } }); s.reload(); } catch (e) { toast(e.message, true); } };
  const day = (d) => fmtDate(d, { day: '2-digit', month: '2-digit', year: 'numeric' });
  return (<><PageHead title={`Hello, ${me.user.full_name.split(' ')[0]}`} sub="Your cleaning checklist" />
    <Load s={s}>{(all) => {
      const today = all.filter((t) => day(t.due_at) === day(new Date())); const other = all.filter((t) => !today.includes(t) && t.status === 'open').sort((a, b) => new Date(a.due_at) - new Date(b.due_at));
      const done = today.filter((t) => t.status === 'done').length; const pct = today.length ? Math.round(100 * done / today.length) : 0;
      const item = (t) => (
        <div key={t.id} className={'task' + (t.status === 'done' ? ' done' : '')}>
          <div style={{ flex: 1 }}><div style={{ fontWeight: 700 }}>{t.title}</div><div className="small muted">{t.branch} · due {fmtTime(t.due_at)}{day(t.due_at) !== day(new Date()) ? ` · ${fmtDate(t.due_at)}` : ''}</div></div>
          <button className={'btn sm ' + (t.status === 'done' ? 'ghost' : 'brass')} onClick={() => toggle(t)}>{t.status === 'done' ? 'Undo' : 'Mark done'}</button>
        </div>);
      return (<>
        <div className="card mb"><div className="row between"><b>Today’s progress</b><span className="small muted">{done} of {today.length} done</span></div><div className="prog"><div style={{ width: pct + '%' }} /></div></div>
        <div className="mb">{today.length ? today.map(item) : <div className="card"><Empty>No cleaning tasks assigned for today.</Empty></div>}</div>
        {other.length > 0 && <><h3 className="mb">Overdue &amp; upcoming</h3>{other.map(item)}</>}</>);
    }}</Load></>);
}
