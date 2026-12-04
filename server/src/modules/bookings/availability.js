// Availability engine (FR-AVL-01..05). All times are minutes since local midnight in the salon's time zone.
const STEP = 15;
const toMin = (t) => { const [h, m] = String(t).split(':'); return Number(h) * 60 + Number(m); };
const fmt = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const LIVE = "b.status NOT IN ('Cancelled','No-show') AND NOT (b.status='Pending Payment' AND b.hold_expires_at <= now())";

function merge(list) {
  const s = [...list].sort((a, b) => a[0] - b[0]); const out = [];
  for (const iv of s) { const l = out[out.length - 1]; if (l && iv[0] <= l[1]) l[1] = Math.max(l[1], iv[1]); else out.push([...iv]); }
  return out;
}
function subtract(free, [bs, be]) {
  const out = [];
  for (const [a, b] of free) { if (be <= a || bs >= b) { out.push([a, b]); continue; } if (bs > a) out.push([a, bs]); if (be < b) out.push([be, b]); }
  return out;
}

// Releases unpaid holds that ran out (FR-AVL-05)
async function releaseExpiredHolds(c) {
  const r = await c.query("UPDATE bookings SET status='Cancelled', hold_expires_at=NULL WHERE status='Pending Payment' AND hold_expires_at <= now() RETURNING booking_id");
  for (const x of r.rows) await require('./pricing').restoreUse(c, x.booking_id);
}
async function salonContext(c) {
  const r = await c.query('SELECT s.*, p.features FROM tenant_settings s JOIN tenants t ON t.tenant_id=s.tenant_id JOIN saas_plans p ON p.plan_id=t.plan_id');
  const s = r.rows[0];
  const n = (await c.query("SELECT to_char(now() AT TIME ZONE $1,'YYYY-MM-DD') AS d, (EXTRACT(HOUR FROM now() AT TIME ZONE $1)*60 + EXTRACT(MINUTE FROM now() AT TIME ZONE $1))::int AS m", [s.timezone])).rows[0];
  return { settings: s, features: s.features || {}, tz: s.timezone, today: n.d, nowMin: n.m };
}
// Barbers (of one branch when branchId is given) who can do ALL the chosen services
async function eligibleBarbers(c, serviceIds, branchId = null) {
  return (await c.query(`SELECT u.user_id AS id, u.name, u.branch_id FROM users u JOIN branches br ON br.branch_id=u.branch_id AND br.is_active
    WHERE u.role='Barber' AND u.status='Active' AND ($2::int IS NULL OR u.branch_id=$2)
    AND NOT EXISTS (SELECT 1 FROM unnest($1::int[]) sid WHERE NOT EXISTS (SELECT 1 FROM barber_services bs WHERE bs.barber_id=u.user_id AND bs.service_id=sid)) ORDER BY u.user_id`, [serviceIds, branchId])).rows;
}

// Per barber: reason (why unavailable), free intervals, busy intervals, and number of bookings that day
async function computeDay(c, ctx, dateStr, barberIds) {
  const out = new Map(barberIds.map((id) => [id, { reason: null, free: [], busy: [], count: 0 }]));
  if (!barberIds.length) return out;
  const dow = (await c.query('SELECT EXTRACT(DOW FROM $1::date)::int AS d', [dateStr])).rows[0].d;
  // opening hours belong to the branch the barber works at
  const branchOf = new Map((await c.query('SELECT user_id, branch_id FROM users WHERE user_id = ANY($1::int[])', [barberIds])).rows.map((r) => [r.user_id, r.branch_id]));
  const hrsRows = (await c.query("SELECT bh.branch_id, to_char(open_time,'HH24:MI') AS o, to_char(close_time,'HH24:MI') AS cl, is_closed FROM business_hours bh JOIN branches br ON br.branch_id=bh.branch_id AND br.is_active WHERE weekday=$1", [dow])).rows;
  const holiday = (await c.query('SELECT 1 FROM holidays WHERE holiday_date=$1', [dateStr])).rowCount > 0;
  if (dateStr < ctx.today) { for (const d of out.values()) d.reason = 'PAST'; return out; }
  if (holiday) { for (const d of out.values()) d.reason = 'CLOSED'; return out; }
  const sched = (await c.query("SELECT barber_id, to_char(start_time,'HH24:MI') AS s, to_char(end_time,'HH24:MI') AS e, to_char(break_start,'HH24:MI') AS bs, to_char(break_end,'HH24:MI') AS be FROM work_schedules WHERE weekday=$1 AND barber_id = ANY($2::int[])", [dow, barberIds])).rows;
  const off = new Set((await c.query('SELECT barber_id FROM barber_days_off WHERE off_date=$1 AND barber_id = ANY($2::int[])', [dateStr, barberIds])).rows.map((r) => r.barber_id));
  const busy = (await c.query(`WITH d AS (SELECT ($1::date + time '00:00') AT TIME ZONE $3 AS ds, (($1::date + 1) + time '00:00') AT TIME ZONE $3 AS de)
    SELECT b.barber_id, GREATEST(0, (EXTRACT(EPOCH FROM (b.start_time - d.ds))/60)::int) AS s, LEAST(1440, (EXTRACT(EPOCH FROM (b.end_time - d.ds))/60)::int) AS e
    FROM bookings b, d WHERE b.barber_id = ANY($2::int[]) AND b.end_time > d.ds AND b.start_time < d.de AND ${LIVE}`, [dateStr, barberIds, ctx.tz])).rows;
  const present = ctx.features.attendance && dateStr === ctx.today
    ? new Set((await c.query('SELECT staff_id FROM attendance_logs WHERE log_date=$1 AND check_in IS NOT NULL AND check_out IS NULL', [dateStr])).rows.map((r) => r.staff_id)) : null;
  for (const id of barberIds) {
    const d = out.get(id);
    const sc = sched.find((x) => x.barber_id === id);
    d.busy = merge(busy.filter((b) => b.barber_id === id).map((b) => [b.s, b.e]));
    d.count = busy.filter((b) => b.barber_id === id).length;
    const hrs = hrsRows.find((h) => h.branch_id === branchOf.get(id));
    if (!hrs || hrs.is_closed) { d.reason = 'CLOSED'; continue; }
    const open = toMin(hrs.o), close = toMin(hrs.cl);
    if (!sc) { d.reason = 'NOT_WORKING'; continue; }
    if (off.has(id)) { d.reason = 'ON_LEAVE'; continue; }
    const start = Math.max(open, toMin(sc.s)), end = Math.min(close, toMin(sc.e));
    if (end <= start) { d.reason = 'NOT_WORKING'; continue; }
    if (present && ctx.nowMin >= start && !present.has(id)) { d.reason = 'ABSENT'; continue; }
    let free = [[start, end]];
    if (sc.bs) free = subtract(free, [toMin(sc.bs), toMin(sc.be)]);
    for (const b of d.busy) free = subtract(free, b);
    if (dateStr === ctx.today) free = subtract(free, [0, Math.ceil(ctx.nowMin / 5) * 5]);
    d.free = free; d.shift = [start, end];
  }
  return out;
}
const fitsAt = (day, s, dur) => day.free.some(([a, b]) => s >= a && s + dur <= b);
function slotsOf(day, dur) {
  const out = [];
  for (const [a, b] of day.free) for (let s = Math.ceil(a / STEP) * STEP; s + dur <= b; s += STEP) out.push(s);
  return out;
}
function reasonFor(day, s, dur, ctx, dateStr) {
  if (day.reason) return day.reason;
  if (dateStr === ctx.today && s < ctx.nowMin) return 'PAST';
  if (day.busy.some(([a, b]) => s < b && s + dur > a)) return 'BARBER_BUSY';
  return 'OUTSIDE_SHIFT';
}
const MESSAGES = {
  PAST: 'That time has already passed.', CLOSED: 'The salon is closed on that day.', NOT_WORKING: 'This barber does not work on that day.',
  ON_LEAVE: 'This barber is on leave that day.', ABSENT: 'This barber has not checked in today.', OUTSIDE_SHIFT: 'That time is outside the barber\'s working hours.',
};
module.exports = { STEP, toMin, fmt, merge, subtract, LIVE, releaseExpiredHolds, salonContext, eligibleBarbers, computeDay, fitsAt, slotsOf, reasonFor, MESSAGES };
