import { useState, useEffect } from 'react';
import { api, session, qs } from '../api';
import { useAuth, go } from '../App.jsx';
import { BookingWizard } from './Public.jsx';
import { Load, useLoad, pkr, fmtDT, fmtDate, fmtTime, Badge, Modal, Stars, Field, useToast, Empty, PageHead, addDays, todayStr, Icon, Avatar } from '../ui.jsx';

const NAV_ICON = { myday: 'home', frontdesk: 'inbox', dashboard: 'grid', calendar: 'calendar', bookings: 'list', new: 'plus', book: 'plus', customers: 'users', tasks: 'task', attendance: 'clock', services: 'scissors', memberships: 'gift', reviews: 'star',
  branches: 'building', employees: 'user', roles: 'shield', schedule: 'calendar', reports: 'chart', subscription: 'card', audit: 'scroll', notifications: 'bell', overview: 'grid', salons: 'building', plans: 'layers' };

export function Shell({ nav, path, children, sub, extra, roleLabel }) {
  const { me, logout } = useAuth();
  const [unread, setUnread] = useState(0); const [open, setOpen] = useState(false); const [menu, setMenu] = useState(false);
  useEffect(() => {
    if (!me || me.is_super_admin) return undefined;
    let on = true; const f = () => !document.hidden && api('/notifications').then((d) => on && setUnread(d.unread)).catch(() => {});
    f(); const t = setInterval(f, 15000); return () => { on = false; clearInterval(t); };
  }, [me]);
  useEffect(() => { setOpen(false); setMenu(false); }, [path]);
  const name = me?.user?.full_name || ''; const salon = me?.tenant?.name;
  return (
    <div className="shell">
      <div className={'scrim' + (open ? ' open' : '')} onClick={() => setOpen(false)} />
      <aside className={'side' + (open ? ' open' : '')} aria-label="Main navigation">
        <div className="brandrow"><span className="mark">G</span><div><div className="brand">Groom<b>Slots</b></div><div className="sub">{sub}</div></div></div>
        {nav.map(([h, items], i) => (<div key={h || i}>{h && <div className="navh">{h}</div>}{items.map(([p, l]) => (
          <a key={p} href={'#' + p} className={'nav' + (path === p || (p !== '/app' && path.startsWith(p + '/')) ? ' on' : '')} aria-current={path === p ? 'page' : undefined}><Icon n={NAV_ICON[p.split('/').pop()]} />{l}{p === '/app/notifications' && unread > 0 && path !== p && <span className="dot">{unread}</span>}</a>))}</div>))}
        <div className="sidefoot"><div className="usercard"><Avatar name={name} /><div style={{ minWidth: 0 }}><div className="n">{name}</div><div className="e">{roleLabel || me?.user?.email}</div></div></div></div>
      </aside>
      <div className="content">
        <header className="topbar">
          <button className="iconbtn burger" onClick={() => setOpen(true)} aria-label="Open menu"><Icon n="menu" size={20} /></button>
          <div className="where">{salon ? <><Icon n="building" size={16} /><span>{salon}</span></> : <span>Platform</span>}</div>{extra}
          <div className="sp" />
          <a className="iconbtn pubicon" href="#/" title="Public site" aria-label="Public site"><Icon n="globe" /></a>
          {!me?.is_super_admin && <a className="iconbtn" href="#/app/notifications" title="Notifications" aria-label="Notifications"><Icon n="bell" />{unread > 0 && <span className="dot" style={{ position: 'absolute', top: 1, right: 0, margin: 0 }}>{unread}</span>}</a>}
          <div style={{ position: 'relative' }}>
            <button className="iconbtn" style={{ width: 'auto', padding: '0 4px' }} onClick={() => setMenu(!menu)} aria-label="Account menu" aria-expanded={menu}><Avatar name={name} size={30} /></button>
            {menu && <div className="menu"><div className="who"><b>{name}</b><div className="small muted">{me?.user?.email}</div></div>
              <a href="#/"><Icon n="globe" /> Public site</a><button onClick={logout}><Icon n="logout" /> Log out</button></div>}
          </div>
        </header>
        <main className="main">{children}</main>
      </div>
    </div>
  );
}

export function CustomerApp({ path }) {
  const { me } = useAuth();
  const nav = [['', [['/app/bookings', 'My bookings'], ['/app/book', 'Book appointment'], ['/app/memberships', 'Memberships'], ['/app/notifications', 'Notifications']]]];
  let page;
  if (path === '/app/book') page = <><PageHead title="Book an appointment" sub={me.tenant.name} /><BookingWizard slug={session.tenant()} mode="customer" /></>;
  else if (path === '/app/memberships') page = <Memberships />;
  else if (path === '/app/notifications') page = <Notifications />;
  else page = <MyBookings />;
  return <Shell nav={nav} path={path === '/app' ? '/app/bookings' : path} sub="Customer account" roleLabel={me.tenant.name}>{page}</Shell>;
}

function MyBookings() {
  const s = useLoad(() => api('/bookings/mine'));
  const toast = useToast(); const [resch, setResch] = useState(null); const [rate, setRate] = useState(null);
  const act = async (fn, ok) => { try { const r = await fn(); toast(ok(r)); s.reload(); } catch (e) { toast(e.message, true); } };
  return (<><PageHead title="My bookings"><a className="btn brass" href="#/app/book">Book appointment</a></PageHead>
    <Load s={s}>{(list) => {
      const up = list.filter((b) => ['pending_payment', 'confirmed', 'checked_in', 'in_service', 'requested'].includes(b.status) && new Date(b.end_at) > new Date());
      const past = list.filter((b) => !up.includes(b));
      const Card = ({ b }) => (
        <div className="card"><div className="row between"><b>{fmtDT(b.start_at)}</b><Badge s={b.status} /></div>
          <div className="small muted mt8">{b.branch_name} · with {b.professional_name}</div><div className="mt8">{b.services}</div>
          <div className="row between mt8"><b>{pkr(b.total_pkr)}</b>{Number(b.discount_pkr) > 0 && <span className="small muted">membership saved {pkr(b.discount_pkr)}</span>}</div>
          <div className="row wrap mt">
            {b.status === 'pending_payment' && <button className="btn sm brass" onClick={() => act(() => api(`/bookings/${b.id}/pay-advance`, { method: 'POST', body: {} }), () => 'Advance paid. Booking confirmed.')}>Pay advance</button>}
            {['confirmed', 'pending_payment'].includes(b.status) && <button className="btn sm ghost" onClick={() => setResch(b)}>Reschedule</button>}
            {['confirmed', 'pending_payment', 'checked_in'].includes(b.status) && <button className="btn sm ghost" onClick={() => act(() => api(`/bookings/${b.id}/cancel`, { method: 'POST', body: { reason: 'Cancelled by customer' } }), (r) => r.refunded_pkr ? `Cancelled. ${pkr(r.refunded_pkr)} refunded.` : 'Booking cancelled.')}>Cancel</button>}
            {b.status === 'completed' && <button className="btn sm ghost" onClick={() => setRate(b)}>Rate visit</button>}
          </div></div>);
      return (<><h2 className="mb">Upcoming</h2>{up.length ? <div className="grid g2 mb">{up.slice().reverse().map((b) => <Card key={b.id} b={b} />)}</div> : <div className="card mb"><Empty>No upcoming bookings. <a href="#/app/book">Book one</a>.</Empty></div>}
        <h2 className="mb">History</h2><div className="grid g2">{past.slice(0, 12).map((b) => <Card key={b.id} b={b} />)}</div></>);
    }}</Load>
    {resch && <Reschedule b={resch} onClose={() => setResch(null)} done={() => { setResch(null); s.reload(); }} />}
    {rate && <Rate b={rate} onClose={() => setRate(null)} done={() => { setRate(null); toast('Thanks for your review'); }} />}
  </>);
}
function Reschedule({ b, onClose, done }) {
  const toast = useToast(); const [date, setDate] = useState(addDays(todayStr(), 1));
  const d = useLoad(async () => { const det = await api(`/bookings/${b.id}`); const a = await api('/public/availability' + qs({ branch_id: b.branch_id, service_ids: det.items.map((i) => i.service_id).join(','), date })); return a; }, [date]);
  const move = async (s) => { try { await api(`/bookings/${b.id}/reschedule`, { method: 'POST', body: { start: s.start, professional_id: s.professional_ids.includes(b.professional_id) ? b.professional_id : null } }); toast('Booking moved'); done(); } catch (e) { toast(e.message, true); } };
  return (<Modal title="Reschedule" onClose={onClose}><Field label="New date"><input type="date" min={todayStr()} value={date} onChange={(e) => setDate(e.target.value)} /></Field>
    <Load s={d}>{(a) => a.slots.length ? <div className="slots">{a.slots.map((s) => <button key={s.start} className="slot" onClick={() => move(s)}>{s.time}</button>)}</div> : <Empty>No free slots that day.</Empty>}</Load></Modal>);
}
function Rate({ b, onClose, done }) {
  const [n, setN] = useState(5); const [c, setC] = useState(''); const toast = useToast();
  const send = async () => { try { await api('/reviews', { method: 'POST', body: { booking_id: b.id, rating: n, comment: c || undefined } }); done(); } catch (e) { toast(e.message, true); } };
  return (<Modal title="Rate your visit" onClose={onClose}><div className="row mb">{[1, 2, 3, 4, 5].map((i) => <button key={i} className={'chip' + (n === i ? ' on' : '')} onClick={() => setN(i)}>{i} ★</button>)}</div>
    <Field label="Comment (optional)"><textarea rows={3} value={c} onChange={(e) => setC(e.target.value)} /></Field><button className="btn brass" onClick={send}>Submit</button></Modal>);
}

function Memberships() {
  const mine = useLoad(() => api('/memberships')); const pk = useLoad(() => api('/packages')); const toast = useToast();
  const buy = async (p) => { try { const r = await api('/memberships/buy', { method: 'POST', body: { package_id: p.id } }); toast(`${p.name} activated (payment ${r.mock_payment.ref})`); mine.reload(); pk.reload(); } catch (e) { toast(e.message, true); } };
  return (<><PageHead title="Memberships" sub="Discounts and session packs from your salon" />
    <h2 className="mb">My memberships</h2>
    <Load s={mine}>{(l) => l.length ? <div className="grid g3 mb">{l.map((m) => <div className="card" key={m.id}><b>{m.package}</b> <Badge s={m.status} /><div className="small muted mt8">Valid {fmtDate(m.starts_on)} – {fmtDate(m.ends_on)}</div>{m.remaining_usage != null && <div className="mt8"><b>{m.remaining_usage}</b> sessions left</div>}{m.benefit_snapshot?.discount_percent > 0 && <div className="mt8">{m.benefit_snapshot.discount_percent}% off services</div>}</div>)}</div> : <div className="card mb"><Empty>No active membership.</Empty></div>}</Load>
    <h2 className="mb">Available packages</h2>
    <Load s={pk}>{(l) => <div className="grid g4">{l.filter((p) => p.active).map((p) => <div className="card" key={p.id}><b>{p.name}</b><div className="small muted">{p.benefits}</div><div className="mt8"><b>{pkr(p.price_pkr)}</b> <span className="small muted">/ {p.validity_days} days</span></div><button className="btn sm brass mt" onClick={() => buy(p)}>Buy (demo payment)</button></div>)}</div>}</Load></>);
}
export function Notifications() {
  const s = useLoad(() => api('/notifications'));
  return (<><PageHead title="Notifications"><button className="btn ghost sm" onClick={async () => { await api('/notifications/read', { method: 'POST' }); s.reload(); }}>Mark all read</button></PageHead>
    <Load s={s}>{(d) => d.rows.length ? <div className="card flat">{d.rows.map((n) => <div key={n.id} className="row between" style={{ padding: '12px 16px', borderBottom: '1px solid var(--line)', background: n.status === 'read' ? 'transparent' : 'var(--brand-l)' }}><span>{n.message}</span><span className="small muted">{fmtDT(n.created_at)}</span></div>)}</div> : <div className="card"><Empty>No notifications yet.</Empty></div>}</Load></>);
}
