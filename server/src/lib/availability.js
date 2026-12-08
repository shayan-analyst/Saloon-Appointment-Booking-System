// Availability engine: shifts - breaks - time off - blocks + extra hours, minus existing bookings (+ buffer).
const { toDate, localDate, localMinutes, weekdayOf, hm, todayLocal, addMin } = require('./util');
const { HttpError, bad } = require('../errors');
const INACTIVE = ['cancelled', 'no_show', 'rejected'];
const PRO_DESIGNATIONS = ['Barber', 'Hair Stylist', 'Spa Therapist'];
const STEP = 15;

// Pending-payment holds that ran out release their slot (FR: slot hold)
async function expireHolds(c) {
  const r = await c.query(`UPDATE bookings SET status = 'cancelled', cancel_reason = 'Advance payment not received in time'
                           WHERE status = 'pending_payment' AND hold_expires_at < now() RETURNING id, tenant_id`);
  for (const b of r.rows) {
    await c.query(`INSERT INTO booking_status_history(tenant_id, booking_id, from_status, to_status, note) VALUES ($1,$2,'pending_payment','cancelled','Hold expired')`, [b.tenant_id, b.id]);
  }
  return r.rowCount;
}

async function loadBranch(c, branchId) {
  const r = await c.query(`SELECT b.*, p.cancel_window_hrs, p.advance_required, p.advance_percent, p.buffer_min, p.booking_horizon_days, p.slot_hold_min, p.no_show_policy
                             FROM branches b LEFT JOIN branch_policies p ON p.branch_id = b.id WHERE b.id = $1`, [branchId]);
  if (!r.rowCount || r.rows[0].status !== 'active') throw new HttpError(404, 'Branch not found.');
  return r.rows[0];
}

async function loadServices(c, branchId, serviceIds) {
  const ids = [...new Set(serviceIds)];
  const r = await c.query(`SELECT s.id, s.name, s.duration_min, s.buffer_min, COALESCE(bs.price_override_pkr, s.price_pkr) AS price_pkr
                             FROM services s JOIN branch_services bs ON bs.service_id = s.id AND bs.branch_id = $1 AND bs.active
                            WHERE s.id = ANY($2) AND s.active`, [branchId, ids]);
  if (r.rowCount !== ids.length) throw bad('One of the selected services is not offered at this branch.');
  return ids.map((id) => r.rows.find((x) => x.id === id));
}

// Free start times for one branch/day. Returns { branch, services, slots: [{ time, start, professional_ids }], professionals }
async function slotsFor(c, { branchId, serviceIds, date, professionalId = null, lead = 30, online = true, ignoreBookingId = null }) {
  const branch = await loadBranch(c, branchId);
  const services = await loadServices(c, branchId, serviceIds);
  const empty = (why) => ({ branch, services, slots: [], professionals: [], closed: why });
  const today = todayLocal();
  if (date < today) return empty('past');
  if (online && date > localDate(addMin(new Date(), (branch.booking_horizon_days || 30) * 1440))) return empty('beyond_horizon');
  const wd = weekdayOf(date);
  const hrs = (await c.query('SELECT open_time, close_time, is_closed FROM branch_hours WHERE branch_id = $1 AND weekday = $2', [branchId, wd])).rows[0];
  if (!hrs || hrs.is_closed) return empty('closed');
  if ((await c.query('SELECT 1 FROM holidays WHERE holiday_date = $1 AND (branch_id IS NULL OR branch_id = $2)', [date, branchId])).rowCount) return empty('holiday');
  const open = hm(hrs.open_time); const close = hm(hrs.close_time);

  const pros = (await c.query(
    `SELECT sp.id, u.full_name, sp.job_designation,
            SUM(COALESCE(ss.duration_override_min, s.duration_min))::int AS dur
       FROM staff_profiles sp JOIN users u ON u.id = sp.user_id
       JOIN staff_branches sb ON sb.staff_id = sp.id AND sb.branch_id = $1
       JOIN staff_services ss ON ss.staff_id = sp.id AND ss.branch_id = $1 AND ss.service_id = ANY($2)
       JOIN services s ON s.id = ss.service_id
      WHERE sp.status = 'active' AND sp.job_designation = ANY($3) AND ($4::uuid IS NULL OR sp.id = $4)
      GROUP BY sp.id, u.full_name, sp.job_designation HAVING COUNT(*) = $5`,
    [branchId, services.map((s) => s.id), PRO_DESIGNATIONS, professionalId, services.length])).rows;
  if (!pros.length) return empty('no_professional');
  const ids = pros.map((p) => p.id);
  const dayStart = toDate(date, '00:00'); const dayEnd = addMin(dayStart, 1440);

  const [shifts, ovr, off, bks] = await Promise.all([
    c.query('SELECT staff_id, start_time, end_time, break_start, break_end FROM staff_shifts WHERE branch_id = $1 AND weekday = $2 AND staff_id = ANY($3)', [branchId, wd, ids]),
    c.query('SELECT staff_id, start_at, end_at, kind FROM availability_overrides WHERE staff_id = ANY($1) AND end_at > $2 AND start_at < $3 AND (branch_id IS NULL OR branch_id = $4)', [ids, dayStart, dayEnd, branchId]),
    c.query(`SELECT staff_id, start_at, end_at FROM time_off WHERE staff_id = ANY($1) AND status = 'approved' AND end_at > $2 AND start_at < $3`, [ids, dayStart, dayEnd]),
    c.query(`SELECT professional_id, start_at, end_at FROM bookings WHERE professional_id = ANY($1) AND status <> ALL($2) AND end_at > $3 AND start_at < $4 AND ($5::uuid IS NULL OR id <> $5)`,
      [ids, INACTIVE, dayStart, dayEnd, ignoreBookingId]),
  ]);
  const gap = Math.max(branch.buffer_min || 0, ...services.map((s) => s.buffer_min || 0));
  const clip = (a, b) => [Math.max(0, localMinutes(a) + (localDate(a) < date ? -1440 : localDate(a) > date ? 1440 : 0)), Math.min(1440, localMinutes(b) + (localDate(b) > date ? 1440 : 0))];
  const nowMin = date === today ? localMinutes(addMin(new Date(), lead)) : -1;

  const bySlot = new Map();
  for (const p of pros) {
    const wins = [];
    for (const s of shifts.rows.filter((x) => x.staff_id === p.id)) {
      const a = hm(s.start_time); const b = hm(s.end_time);
      if (s.break_start && s.break_end) { wins.push([a, hm(s.break_start)], [hm(s.break_end), b]); } else wins.push([a, b]);
    }
    for (const o of ovr.rows.filter((x) => x.staff_id === p.id && x.kind === 'extra')) wins.push(clip(o.start_at, o.end_at));
    const busy = [];
    for (const o of ovr.rows.filter((x) => x.staff_id === p.id && x.kind === 'block')) busy.push(clip(o.start_at, o.end_at));
    for (const o of off.rows.filter((x) => x.staff_id === p.id)) busy.push(clip(o.start_at, o.end_at));
    for (const b of bks.rows.filter((x) => x.professional_id === p.id)) { const [s, e] = clip(b.start_at, b.end_at); busy.push([s - gap, e + gap]); }
    for (const [ws, we] of wins) {
      const lo = Math.max(ws, open); const hi = Math.min(we, close);
      for (let t = Math.ceil(lo / STEP) * STEP; t + p.dur <= hi; t += STEP) {
        if (t < nowMin) continue;
        if (busy.some(([bs, be]) => t < be && t + p.dur > bs)) continue;
        if (!bySlot.has(t)) bySlot.set(t, new Set());
        bySlot.get(t).add(p.id);
      }
    }
  }
  const pad = (n) => String(n).padStart(2, '0');
  const slots = [...bySlot.entries()].sort((a, b) => a[0] - b[0]).map(([t, set]) => {
    const time = `${pad(Math.floor(t / 60))}:${pad(t % 60)}`;
    return { time, start: toDate(date, time).toISOString(), professional_ids: [...set] };
  });
  return { branch, services, slots, professionals: pros.map((p) => ({ id: p.id, full_name: p.full_name, designation: p.job_designation, duration_min: p.dur })) };
}

// Is this exact start free? Returns { professional, duration, ... } or throws SLOT_TAKEN.
async function resolveSlot(c, { branchId, serviceIds, start, professionalId, lead, online, ignoreBookingId }) {
  const startDate = new Date(start);
  const date = localDate(startDate);
  const res = await slotsFor(c, { branchId, serviceIds, date, professionalId, lead, online, ignoreBookingId });
  const time = `${String(Math.floor(localMinutes(startDate) / 60)).padStart(2, '0')}:${String(localMinutes(startDate) % 60).padStart(2, '0')}`;
  const slot = res.slots.find((s) => s.time === time);
  if (!slot) throw new HttpError(409, 'That time is no longer available. Please pick another slot.', { code: 'SLOT_TAKEN' });
  let pick = professionalId;
  if (!pick) {
    // auto-assign: the least busy eligible professional that day
    const load = await c.query(`SELECT professional_id, count(*)::int n FROM bookings WHERE professional_id = ANY($1) AND status <> ALL($2) AND start_at >= $3 AND start_at < $4 GROUP BY 1`,
      [slot.professional_ids, INACTIVE, toDate(date, '00:00'), toDate(date, '23:59')]);
    const n = new Map(load.rows.map((x) => [x.professional_id, x.n]));
    pick = [...slot.professional_ids].sort((a, b) => (n.get(a) || 0) - (n.get(b) || 0))[0];
  }
  const pro = res.professionals.find((p) => p.id === pick);
  return { ...res, professional: pro, assign_mode: professionalId ? 'manual' : 'auto', startDate, endDate: addMin(startDate, pro.duration_min) };
}
module.exports = { expireHolds, loadBranch, loadServices, slotsFor, resolveSlot, INACTIVE, PRO_DESIGNATIONS };
