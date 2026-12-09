// Daily operations: dashboard, attendance, cleaning tasks, notifications, reports, audit log
const express = require('express');
const { HttpError, bad, forbidden, notFound, conflict } = require('../errors');
const { tenantAuth, need, guardBranch } = require('../middleware/context');
const { z, uuid, dateStr, toDate, localDate, todayLocal, hm, localMinutes, weekdayOf, audit } = require('../lib/util');
const r = express.Router();
r.use(...tenantAuth);

// ---------- dashboard (today, for one branch or all the caller may see)
r.get('/dashboard', async (req, res) => {
  const a = req.access;
  if (!a.isPlatform && !(a.isStaff && a.can('booking.view'))) throw forbidden();
  const scope = a.isOwner || a.isPlatform ? null : (a.branches('booking.view') ?? []);
  const bid = req.query.branch_id ? uuid.parse(req.query.branch_id) : null;
  const today = todayLocal(); const from = toDate(today, '00:00'); const to = toDate(today, '23:59:59');
  res.json(await req.db(async (c) => {
    const f = [scope, bid, from, to];
    const base = `FROM bookings b WHERE ($1::uuid[] IS NULL OR b.branch_id = ANY($1)) AND ($2::uuid IS NULL OR b.branch_id = $2) AND b.start_at >= $3 AND b.start_at <= $4`;
    const [kpi, rev, next, pros, tasks, week] = await Promise.all([
      c.query(`SELECT count(*) FILTER (WHERE status NOT IN ('cancelled','rejected')) AS total, count(*) FILTER (WHERE status = 'completed') AS completed, count(*) FILTER (WHERE status = 'in_service') AS in_service,
                      count(*) FILTER (WHERE status IN ('confirmed','checked_in','pending_payment')) AS upcoming, count(*) FILTER (WHERE status = 'no_show') AS no_shows, count(*) FILTER (WHERE status = 'cancelled') AS cancelled ${base}`, f),
      c.query(`SELECT COALESCE(sum(p.amount_pkr) FILTER (WHERE p.kind <> 'refund' AND p.status IN ('succeeded','refunded','partially_refunded')),0) - COALESCE(sum(p.amount_pkr) FILTER (WHERE p.kind = 'refund' AND p.status = 'succeeded'),0) AS revenue
                 FROM payments p WHERE ($1::uuid[] IS NULL OR p.branch_id = ANY($1)) AND ($2::uuid IS NULL OR p.branch_id = $2) AND p.created_at >= $3 AND p.created_at <= $4`, f),
      c.query(`SELECT b.id, b.start_at, b.status, b.branch_id, cu.full_name AS customer, u.full_name AS professional, (SELECT string_agg(s.name, ', ') FROM booking_items bi JOIN services s ON s.id = bi.service_id WHERE bi.booking_id = b.id) AS services
                 FROM bookings b JOIN customers cu ON cu.id = b.customer_id JOIN staff_profiles sp ON sp.id = b.professional_id JOIN users u ON u.id = sp.user_id
                WHERE ($1::uuid[] IS NULL OR b.branch_id = ANY($1)) AND ($2::uuid IS NULL OR b.branch_id = $2) AND b.end_at >= now() AND b.start_at <= $4 AND $3::timestamptz IS NOT NULL AND b.status IN ('confirmed','checked_in','in_service','pending_payment') ORDER BY b.start_at LIMIT 8`, f),
      c.query(`SELECT count(DISTINCT al.staff_id) AS present FROM attendance_logs al WHERE al.event_time >= $3 AND al.event_type = 'check_in' AND ($1::uuid[] IS NULL OR al.branch_id = ANY($1)) AND ($2::uuid IS NULL OR al.branch_id = $2) AND $4::timestamptz IS NOT NULL`, f),
      c.query(`SELECT count(*) FILTER (WHERE status = 'open') AS open, count(*) FILTER (WHERE status = 'done') AS done FROM cleaning_tasks t WHERE t.due_at >= $3 AND t.due_at <= $4 AND ($1::uuid[] IS NULL OR t.branch_id = ANY($1)) AND ($2::uuid IS NULL OR t.branch_id = $2)`, f),
      c.query(`SELECT d::date AS day, (SELECT count(*) FROM bookings b WHERE b.start_at >= (d::date::timestamp AT TIME ZONE 'Asia/Karachi') AND b.start_at < ((d::date + 1)::timestamp AT TIME ZONE 'Asia/Karachi') AND b.status NOT IN ('cancelled','rejected','no_show') AND ($1::uuid[] IS NULL OR b.branch_id = ANY($1)) AND ($2::uuid IS NULL OR b.branch_id = $2)) AS bookings
                 FROM generate_series(($3::timestamptz AT TIME ZONE 'Asia/Karachi')::date - 6, ($4::timestamptz AT TIME ZONE 'Asia/Karachi')::date, interval '1 day') d`, f),
    ]);
    return { date: today, kpi: kpi.rows[0], revenue_pkr: rev.rows[0].revenue, next: next.rows, staff_present: pros.rows[0].present, tasks: tasks.rows[0], week: week.rows };
  }));
});

// ---------- attendance (device kiosk or manual entry)
r.post('/attendance', async (req, res) => {
  const b = z.object({ staff_id: uuid.optional(), branch_id: uuid, event_type: z.enum(['check_in', 'check_out']), source: z.enum(['device', 'manual']).default('manual'), device_id: z.string().max(40).optional(), note: z.string().max(200).optional() }).parse(req.body);
  const staffId = b.staff_id || req.access.staffId;
  if (!staffId) throw bad('No staff member selected.');
  if (staffId === req.access.staffId) { if (!req.access.can('attendance.own') && !req.access.can('attendance.record', b.branch_id)) throw forbidden(); }
  else guardBranch(req, 'attendance.record', b.branch_id);
  res.status(201).json(await req.db(async (c) => {
    if (!(await c.query('SELECT 1 FROM staff_branches WHERE staff_id = $1 AND branch_id = $2', [staffId, b.branch_id])).rowCount) throw bad('This employee does not work at this branch.');
    const last = (await c.query(`SELECT event_type, event_time FROM attendance_logs WHERE staff_id = $1 AND event_time >= now() - interval '20 hours' ORDER BY event_time DESC LIMIT 1`, [staffId])).rows[0];
    if (b.event_type === 'check_in' && last?.event_type === 'check_in') throw conflict('Already checked in.');
    if (b.event_type === 'check_out' && (!last || last.event_type === 'check_out')) throw conflict('Not checked in.');
    return (await c.query('INSERT INTO attendance_logs(tenant_id, branch_id, staff_id, device_id, event_type, event_time, source, recorded_by, note) VALUES ($1,$2,$3,$4,$5,now(),$6,$7,$8) RETURNING *',
      [req.tenant.id, b.branch_id, staffId, b.device_id || (b.source === 'device' ? 'KIOSK' : null), b.event_type, b.source, req.user.id, b.note || null])).rows[0];
  }));
});
// Day sheet for a branch: first in, last out, late minutes against the shift
r.get('/attendance', need('attendance.view'), async (req, res) => {
  const q = z.object({ branch_id: uuid, date: dateStr.default(todayLocal()) }).parse(req.query);
  guardBranch(req, 'attendance.view', q.branch_id);
  const wd = weekdayOf(q.date);
  res.json(await req.db(async (c) => {
    const staff = (await c.query(
      `SELECT sp.id, u.full_name, sp.job_designation, sp.employee_code,
              (SELECT min(start_time) FROM staff_shifts s WHERE s.staff_id = sp.id AND s.branch_id = $1 AND s.weekday = $2) AS shift_start,
              (SELECT bh.open_time FROM branch_hours bh WHERE bh.branch_id = $1 AND bh.weekday = $2) AS open_time,
              (SELECT min(event_time) FROM attendance_logs a WHERE a.staff_id = sp.id AND a.branch_id = $1 AND a.event_type = 'check_in' AND a.event_time >= $3 AND a.event_time <= $4) AS first_in,
              (SELECT max(event_time) FROM attendance_logs a WHERE a.staff_id = sp.id AND a.branch_id = $1 AND a.event_type = 'check_out' AND a.event_time >= $3 AND a.event_time <= $4) AS last_out,
              (SELECT status FROM time_off t WHERE t.staff_id = sp.id AND t.status = 'approved' AND t.start_at <= $4 AND t.end_at >= $3 LIMIT 1) AS leave
         FROM staff_profiles sp JOIN users u ON u.id = sp.user_id JOIN staff_branches sb ON sb.staff_id = sp.id AND sb.branch_id = $1 WHERE sp.status = 'active' ORDER BY u.full_name`,
      [q.branch_id, wd, toDate(q.date, '00:00'), toDate(q.date, '23:59:59')])).rows;
    return staff.map((s) => {
      const start = s.shift_start || s.open_time;
      const late = s.first_in && start ? Math.max(0, localMinutes(s.first_in) - hm(start)) : null;
      const status = s.leave ? 'on_leave' : s.first_in ? (s.last_out ? 'completed' : 'present') : (start ? 'absent' : 'off');
      return { ...s, late_min: late, status };
    });
  }));
});
r.get('/attendance/me', async (req, res) => {
  if (!req.access.staffId) throw forbidden();
  res.json((await req.db((c) => c.query(`SELECT a.event_type, a.event_time, a.source, a.device_id, b.name AS branch FROM attendance_logs a JOIN branches b ON b.id = a.branch_id WHERE a.staff_id = $1 ORDER BY a.event_time DESC LIMIT 30`, [req.access.staffId]))).rows);
});

// ---------- cleaning tasks
r.get('/tasks', async (req, res) => {
  const a = req.access;
  const manage = a.branches('task.manage');
  if (!a.can('task.view.own') && !a.can('task.manage')) throw forbidden();
  res.json((await req.db((c) => c.query(
    `SELECT t.id, t.branch_id, b.name AS branch, t.title, t.due_at, t.status, t.completed_at, t.assigned_to, u.full_name AS assignee
       FROM cleaning_tasks t JOIN branches b ON b.id = t.branch_id JOIN staff_profiles sp ON sp.id = t.assigned_to JOIN users u ON u.id = sp.user_id
      WHERE (($1::uuid[] IS NULL AND $3) OR t.branch_id = ANY($1) OR t.assigned_to = $2) AND ($4::uuid IS NULL OR t.branch_id = $4)
        AND t.due_at >= now() - interval '2 days' AND t.due_at <= now() + interval '2 days' ORDER BY t.due_at`, [manage, a.staffId, a.can('task.manage'), req.query.branch_id || null]))).rows);
});
r.post('/tasks', need('task.manage'), async (req, res) => {
  const b = z.object({ branch_id: uuid, assigned_to: uuid, title: z.string().min(3).max(160), due_at: z.string().datetime({ offset: true }) }).parse(req.body);
  guardBranch(req, 'task.manage', b.branch_id);
  res.status(201).json((await req.db((c) => c.query('INSERT INTO cleaning_tasks(tenant_id, branch_id, assigned_to, title, due_at) VALUES ($1,$2,$3,$4,$5) RETURNING *', [req.tenant.id, b.branch_id, b.assigned_to, b.title, b.due_at]))).rows[0]);
});
// One click: today's standard cleaning checklist for every active cleaner of a branch (skips tasks that already exist)
r.post('/tasks/daily', need('task.manage'), async (req, res) => {
  const b = z.object({ branch_id: uuid }).parse(req.body);
  guardBranch(req, 'task.manage', b.branch_id);
  const today = todayLocal();
  const list = [['Sanitise chairs and tools', '11:30'], ['Mop floors and wash basins', '15:00'], ['Restock towels and products', '18:00']];
  res.status(201).json(await req.db(async (c) => {
    const cl = (await c.query(`SELECT sp.id FROM staff_profiles sp JOIN staff_branches sb ON sb.staff_id = sp.id WHERE sb.branch_id = $1 AND sp.job_designation = 'Cleaner' AND sp.status = 'active'`, [b.branch_id])).rows;
    if (!cl.length) throw bad('This branch has no active cleaner. Add one under Employees first.');
    let created = 0;
    for (const x of cl) for (const [title, at] of list) {
      const r2 = await c.query(`INSERT INTO cleaning_tasks(tenant_id, branch_id, assigned_to, title, due_at) SELECT $1::uuid,$2::uuid,$3::uuid,$4::text,$5::timestamptz WHERE NOT EXISTS (SELECT 1 FROM cleaning_tasks WHERE assigned_to = $3::uuid AND title = $4::text AND due_at = $5::timestamptz)`, [req.tenant.id, b.branch_id, x.id, title, toDate(today, at)]);
      created += r2.rowCount;
    }
    return { created, cleaners: cl.length };
  }));
});
r.patch('/tasks/:id', async (req, res) => {
  const b = z.object({ status: z.enum(['open', 'done']) }).parse(req.body);
  res.json(await req.db(async (c) => {
    const t = (await c.query('SELECT * FROM cleaning_tasks WHERE id = $1', [uuid.parse(req.params.id)])).rows[0];
    if (!t) throw notFound('Task not found.');
    const own = t.assigned_to === req.access.staffId && req.access.can('task.view.own');
    if (!own && !req.access.can('task.manage', t.branch_id)) throw forbidden();
    await c.query('UPDATE cleaning_tasks SET status = $2, completed_at = CASE WHEN $2 = \'done\' THEN now() END WHERE id = $1', [t.id, b.status]);
    return { id: t.id, status: b.status };
  }));
});

// ---------- notifications (in-app inbox)
r.get('/notifications', async (req, res) => {
  res.json(await req.db(async (c) => {
    const rows = (await c.query(`SELECT id, event_type, message, status, created_at, booking_id FROM notifications WHERE recipient_user_id = $1 OR ($2::uuid IS NOT NULL AND customer_id = $2) ORDER BY created_at DESC LIMIT 40`, [req.user.id, req.access.customerId])).rows;
    return { unread: rows.filter((x) => x.status !== 'read').length, rows };
  }));
});
r.post('/notifications/read', async (req, res) => {
  await req.db((c) => c.query(`UPDATE notifications SET status = 'read' WHERE (recipient_user_id = $1 OR ($2::uuid IS NOT NULL AND customer_id = $2)) AND status <> 'read'`, [req.user.id, req.access.customerId]));
  res.json({ ok: true });
});

// ---------- reports
async function reportData(req, q) {
  const scope = req.access.branches('report.view');
  const from = toDate(q.from, '00:00'); const to = toDate(q.to, '23:59:59');
  return req.db(async (c) => {
    const f = [scope, q.branch_id || null, from, to];
    const B = `($1::uuid[] IS NULL OR b.branch_id = ANY($1)) AND ($2::uuid IS NULL OR b.branch_id = $2) AND b.start_at >= $3 AND b.start_at <= $4`;
    const P = `($1::uuid[] IS NULL OR p.branch_id = ANY($1)) AND ($2::uuid IS NULL OR p.branch_id = $2) AND p.created_at >= $3 AND p.created_at <= $4`;
    const net = `COALESCE(sum(p.amount_pkr) FILTER (WHERE p.kind <> 'refund' AND p.status IN ('succeeded','refunded','partially_refunded')),0) - COALESCE(sum(p.amount_pkr) FILTER (WHERE p.kind = 'refund' AND p.status = 'succeeded'),0)`;
    const [sum, daily, svc, pro, brn, src, rating] = await Promise.all([
      c.query(`SELECT count(*) AS bookings, count(*) FILTER (WHERE status = 'completed') AS completed, count(*) FILTER (WHERE status = 'cancelled') AS cancelled, count(*) FILTER (WHERE status = 'no_show') AS no_shows,
                      COALESCE(sum(total_pkr) FILTER (WHERE status = 'completed'),0) AS billed, COALESCE(sum(discount_pkr) FILTER (WHERE status = 'completed'),0) AS discounts,
                      count(DISTINCT customer_id) AS customers FROM bookings b WHERE ${B}`, f),
      c.query(`SELECT (p.created_at AT TIME ZONE 'Asia/Karachi')::date AS day, ${net} AS revenue FROM payments p WHERE ${P} GROUP BY 1 ORDER BY 1`, f),
      c.query(`SELECT s.name, count(*) AS bookings, sum(bi.price_snapshot) AS revenue FROM booking_items bi JOIN bookings b ON b.id = bi.booking_id JOIN services s ON s.id = bi.service_id WHERE b.status = 'completed' AND ${B} GROUP BY s.name ORDER BY revenue DESC LIMIT 10`, f),
      c.query(`SELECT u.full_name AS name, sp.job_designation AS role, count(*) FILTER (WHERE b.status = 'completed') AS completed, count(*) FILTER (WHERE b.status = 'no_show') AS no_shows, COALESCE(sum(b.total_pkr) FILTER (WHERE b.status = 'completed'),0) AS revenue,
                      (SELECT round(avg(rv.rating)::numeric,1) FROM reviews rv JOIN bookings k ON k.id = rv.booking_id WHERE k.professional_id = sp.id AND k.start_at >= $3 AND k.start_at <= $4) AS rating
                 FROM bookings b JOIN staff_profiles sp ON sp.id = b.professional_id JOIN users u ON u.id = sp.user_id WHERE ${B} GROUP BY sp.id, u.full_name, sp.job_designation ORDER BY revenue DESC LIMIT 15`, f),
      c.query(`SELECT br.name, br.branch_code, count(*) FILTER (WHERE b.status = 'completed') AS completed, COALESCE(sum(b.total_pkr) FILTER (WHERE b.status = 'completed'),0) AS revenue FROM bookings b JOIN branches br ON br.id = b.branch_id WHERE ${B} GROUP BY br.id ORDER BY revenue DESC`, f),
      c.query(`SELECT b.source, count(*) AS bookings FROM bookings b WHERE ${B} GROUP BY 1 ORDER BY 2 DESC`, f),
      c.query(`SELECT round(avg(rv.rating)::numeric,2) AS avg, count(*) AS count FROM reviews rv JOIN bookings b ON b.id = rv.booking_id WHERE ${B}`, f),
    ]);
    const pay = (await c.query(`SELECT ${net} AS revenue FROM payments p WHERE ${P}`, f)).rows[0].revenue;
    const s = sum.rows[0];
    return { from: q.from, to: q.to, summary: { ...s, revenue_pkr: pay, avg_ticket_pkr: s.completed ? Math.round(s.billed / s.completed) : 0, no_show_rate: s.bookings ? Math.round(1000 * s.no_shows / s.bookings) / 10 : 0, rating: rating.rows[0] },
      daily: daily.rows, services: svc.rows, professionals: pro.rows, branches: brn.rows, sources: src.rows };
  });
}
const rangeSchema = z.object({ branch_id: uuid.optional(), from: dateStr.default(() => localDate(new Date(Date.now() - 29 * 864e5))), to: dateStr.default(todayLocal) });
r.get('/reports/summary', need('report.view'), async (req, res) => {
  const q = rangeSchema.parse(req.query);
  if (q.branch_id) guardBranch(req, 'report.view', q.branch_id);
  else if (!req.tenant.features?.multi_branch_reports && (req.access.branches('report.view') === null) && false) throw forbidden();
  res.json(await reportData(req, q));
});
r.get('/reports/export', need('report.view'), async (req, res) => {
  if (!req.tenant.features?.export) throw new HttpError(403, `Report export is not included in the ${req.tenant.plan_name} plan.`, { code: 'PLAN_FEATURE' });
  const d = await reportData(req, rangeSchema.parse(req.query));
  const lines = ['section,name,bookings_or_completed,revenue_pkr', ...d.services.map((x) => `service,"${x.name}",${x.bookings},${x.revenue}`), ...d.professionals.map((x) => `professional,"${x.name}",${x.completed},${x.revenue}`), ...d.branches.map((x) => `branch,"${x.name}",${x.completed},${x.revenue}`), ...d.daily.map((x) => `day,${localDate(x.day)},,${x.revenue}`)];
  res.setHeader('Content-Type', 'text/csv'); res.setHeader('Content-Disposition', `attachment; filename="report-${d.from}-${d.to}.csv"`); res.send(lines.join('\n'));
});

// ---------- audit log (depth depends on plan: own / expanded / advanced)
r.get('/audit', need('audit.view'), async (req, res) => {
  const level = req.tenant.features?.audit || 'own';
  const lim = Math.min(parseInt(req.query.limit || '100', 10) || 100, 300);
  res.json({ level, rows: (await req.db((c) => c.query(
    `SELECT a.id, a.action, a.target_type, a.target_id, a.metadata, a.created_at, u.full_name AS actor FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_id
      WHERE ($1 <> 'own' OR a.actor_id = $2) AND ($1 <> 'expanded' OR a.created_at > now() - interval '30 days') AND ($3::text IS NULL OR a.action LIKE $3 || '%')
      ORDER BY a.created_at DESC LIMIT ${lim}`, [level, req.user.id, req.query.action || null]))).rows });
});
module.exports = r;
