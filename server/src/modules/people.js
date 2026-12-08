// Employees, roles & permissions, skills, shifts, time off, availability overrides
const express = require('express');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const cfg = require('../config');
const { HttpError, bad, forbidden, notFound, conflict } = require('../errors');
const { tenantAuth, need, guardBranch } = require('../middleware/context');
const { z, uuid, timeStr, audit, notify } = require('../lib/util');
const r = express.Router();
r.use(...tenantAuth);

const DESIGNATIONS = ['Barber', 'Hair Stylist', 'Spa Therapist', 'Receptionist', 'Cleaner', 'Branch Manager', 'Other'];
const PRO = ['Barber', 'Hair Stylist', 'Spa Therapist'];
const DEFAULT_ROLE = { Barber: 'service_professional', 'Hair Stylist': 'service_professional', 'Spa Therapist': 'service_professional', Receptionist: 'receptionist', Cleaner: 'cleaner', 'Branch Manager': 'branch_manager' };
const CUSTOM_ROLE_CAP = { basic: 2, tenant: 6, advanced: 50 };

// Permission-safety rule: you can only hand out permissions you hold yourself (for that branch)
async function assertGrantable(c, req, roleId, branchId) {
  const perms = (await c.query('SELECT p.permission_key FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id WHERE rp.role_id = $1', [roleId])).rows.map((x) => x.permission_key);
  const missing = perms.filter((k) => !req.access.can(k, branchId || undefined) || (!branchId && req.access.branches(k) !== null && !req.access.isPlatform));
  if (missing.length) throw new HttpError(403, 'You cannot grant permissions you do not hold yourself.', { code: 'PERMISSION_SAFETY', missing });
}

async function checkSeats(c, req, branchIds, ignoreStaffId) {
  for (const bid of branchIds) {
    const n = (await c.query(`SELECT count(*)::int n FROM staff_branches sb JOIN staff_profiles sp ON sp.id = sb.staff_id WHERE sb.branch_id = $1 AND sp.status <> 'deactivated' AND ($2::uuid IS NULL OR sp.id <> $2)`, [bid, ignoreStaffId || null])).rows[0].n;
    if (n >= req.tenant.staff_per_branch_limit) {
      const bn = (await c.query('SELECT name FROM branches WHERE id = $1', [bid])).rows[0]?.name;
      throw new HttpError(409, `${bn || 'This branch'} already has ${n} staff, the limit of the ${req.tenant.plan_name} plan (${req.tenant.staff_per_branch_limit} per branch). Upgrade the plan to add more.`, { code: 'PLAN_LIMIT' });
    }
  }
}

async function assignRole(c, req, userId, roleId, branchIds) {
  const role = (await c.query('SELECT id, scope, code FROM roles WHERE id = $1', [roleId])).rows[0];
  if (!role) throw notFound('Role not found.');
  if (role.code === 'owner') throw forbidden('The owner role cannot be assigned.');
  const targets = role.scope === 'tenant' ? [null] : branchIds;
  for (const b of targets) {
    if (b) guardBranch(req, 'staff.role.assign', b); else if (req.access.branches('staff.role.assign') !== null) throw forbidden('Tenant-wide roles need tenant-wide authority.');
    await assertGrantable(c, req, roleId, b);
    await c.query('INSERT INTO user_role_assignments(tenant_id, user_id, role_id, branch_id, assigned_by) VALUES ($1,$2,$3,$4,$5)', [req.tenant.id, userId, roleId, b, req.user.id]);
  }
}

// ---------- employees
const LIST = `
  SELECT sp.id, sp.user_id, sp.employee_code, sp.job_designation, sp.status, sp.hire_date, sp.bio, u.full_name, u.email, u.phone, tm.is_owner,
         (SELECT json_agg(json_build_object('id', b.id, 'code', b.branch_code, 'name', b.name) ORDER BY b.branch_code) FROM staff_branches sb JOIN branches b ON b.id = sb.branch_id WHERE sb.staff_id = sp.id) AS branches,
         (SELECT json_agg(DISTINCT jsonb_build_object('role_id', r.id, 'role', r.name, 'code', r.code, 'branch_id', ura.branch_id)) FROM user_role_assignments ura JOIN roles r ON r.id = ura.role_id WHERE ura.user_id = sp.user_id AND (ura.valid_to IS NULL OR ura.valid_to > now())) AS roles
    FROM staff_profiles sp JOIN users u ON u.id = sp.user_id JOIN tenant_memberships tm ON tm.user_id = sp.user_id`;

r.get('/employees', need('staff.view'), async (req, res) => {
  const q = z.object({ branch_id: uuid.optional(), designation: z.string().optional(), status: z.string().optional(), q: z.string().max(60).optional() }).parse(req.query);
  const scope = req.access.branches('staff.view');
  res.json((await req.db((c) => c.query(
    `${LIST} WHERE ($1::uuid IS NULL OR EXISTS (SELECT 1 FROM staff_branches x WHERE x.staff_id = sp.id AND x.branch_id = $1))
       AND ($2::uuid[] IS NULL OR EXISTS (SELECT 1 FROM staff_branches x WHERE x.staff_id = sp.id AND x.branch_id = ANY($2)))
       AND ($3::text IS NULL OR sp.job_designation = $3) AND ($4::text IS NULL OR sp.status = $4) AND ($5::text IS NULL OR u.full_name ILIKE $5 OR u.email ILIKE $5)
     ORDER BY sp.employee_code`, [q.branch_id || null, scope, q.designation || null, q.status || null, q.q ? `%${q.q}%` : null]))).rows);
});

r.get('/employees/:id', need('staff.view'), async (req, res) => {
  const id = uuid.parse(req.params.id);
  res.json(await req.db(async (c) => {
    const e = (await c.query(`${LIST} WHERE sp.id = $1`, [id])).rows[0];
    if (!e) throw notFound('Employee not found.');
    const scope = req.access.branches('staff.view');
    if (scope !== null && !(e.branches || []).some((b) => scope.includes(b.id))) throw forbidden();
    const [shifts, skills, off, ovr, att] = await Promise.all([
      c.query('SELECT branch_id, weekday, start_time, end_time, break_start, break_end FROM staff_shifts WHERE staff_id = $1 ORDER BY weekday, start_time', [id]),
      c.query('SELECT ss.branch_id, ss.service_id, s.name, ss.duration_override_min FROM staff_services ss JOIN services s ON s.id = ss.service_id WHERE ss.staff_id = $1 ORDER BY s.name', [id]),
      c.query('SELECT id, branch_id, start_at, end_at, reason, status FROM time_off WHERE staff_id = $1 AND end_at > now() - interval \'30 days\' ORDER BY start_at', [id]),
      c.query('SELECT id, branch_id, start_at, end_at, kind, reason FROM availability_overrides WHERE staff_id = $1 AND end_at > now() ORDER BY start_at', [id]),
      c.query('SELECT event_type, event_time, source, device_id FROM attendance_logs WHERE staff_id = $1 ORDER BY event_time DESC LIMIT 14', [id]),
    ]);
    return { ...e, shifts: shifts.rows, skills: skills.rows, time_off: off.rows, overrides: ovr.rows, attendance: att.rows };
  }));
});

const empSchema = z.object({
  full_name: z.string().min(2).max(120), email: z.string().email(), phone: z.string().max(30).optional(), password: z.string().min(8).max(72).optional(),
  job_designation: z.enum(DESIGNATIONS), branch_ids: z.array(uuid).min(1), role_id: uuid.optional(), hire_date: z.string().optional(), bio: z.string().max(300).optional(), service_ids: z.array(uuid).optional(),
});
r.post('/employees', need('staff.manage'), async (req, res) => {
  const b = empSchema.parse(req.body);
  for (const bid of b.branch_ids) guardBranch(req, 'staff.manage', bid);
  const temp = b.password || crypto.randomBytes(6).toString('base64url');
  const hash = await bcrypt.hash(temp, cfg.bcryptRounds);
  res.status(201).json(await req.db(async (c) => {
    await checkSeats(c, req, b.branch_ids);
    const dupe = (await c.query('SELECT id FROM users WHERE lower(email) = lower($1)', [b.email])).rows[0];
    if (dupe) throw conflict('A user with this email already exists.');
    const roleId = b.role_id || (await c.query(`SELECT id FROM roles WHERE code = $1 AND tenant_id IS NULL`, [DEFAULT_ROLE[b.job_designation] || 'cleaner'])).rows[0]?.id;
    if (b.job_designation === 'Other' && !b.role_id) throw bad('Choose a role for this employee.');
    const user = (await c.query('INSERT INTO users(email, password_hash, full_name, phone) VALUES ($1,$2,$3,$4) RETURNING id', [b.email, hash, b.full_name, b.phone || null])).rows[0];
    await c.query('INSERT INTO tenant_memberships(tenant_id, user_id) VALUES ($1,$2)', [req.tenant.id, user.id]);
    const first = (await c.query('SELECT branch_code FROM branches WHERE id = $1', [b.branch_ids[0]])).rows[0].branch_code;
    const seq = (await c.query(`SELECT count(*)::int n FROM staff_profiles WHERE employee_code LIKE $1`, [first + '-E%'])).rows[0].n + 1;
    let code = `${first}-E${String(seq).padStart(2, '0')}`;
    while ((await c.query('SELECT 1 FROM staff_profiles WHERE employee_code = $1', [code])).rowCount) code = `${first}-E${String(Math.floor(Math.random() * 900 + 100))}`;
    const sp = (await c.query('INSERT INTO staff_profiles(tenant_id, user_id, employee_code, job_designation, hire_date, bio) VALUES ($1,$2,$3,$4,COALESCE($5::date, current_date),$6) RETURNING id', [req.tenant.id, user.id, code, b.job_designation, b.hire_date || null, b.bio || null])).rows[0];
    for (const bid of b.branch_ids) await c.query('INSERT INTO staff_branches(tenant_id, staff_id, branch_id) VALUES ($1,$2,$3)', [req.tenant.id, sp.id, bid]);
    await assignRole(c, req, user.id, roleId, b.branch_ids);
    if (PRO.includes(b.job_designation)) {
      for (const bid of b.branch_ids) {
        await c.query(`INSERT INTO staff_services(tenant_id, branch_id, staff_id, service_id)
                       SELECT $1, $2, $3, s.id FROM services s JOIN branch_services bs ON bs.service_id = s.id AND bs.branch_id = $2 AND bs.active
                        WHERE s.active AND $4 = ANY(s.eligible_designations) AND ($5::uuid[] IS NULL OR s.id = ANY($5)) ON CONFLICT DO NOTHING`, [req.tenant.id, bid, sp.id, b.job_designation, b.service_ids || null]);
        await c.query(`INSERT INTO staff_shifts(tenant_id, branch_id, staff_id, weekday, start_time, end_time, break_start, break_end)
                       SELECT $1, $2, $3, h.weekday, h.open_time, h.close_time, '14:00', '15:00' FROM branch_hours h WHERE h.branch_id = $2 AND NOT h.is_closed AND h.weekday <> 0 AND h.close_time > '15:00'`, [req.tenant.id, bid, sp.id]);
      }
    }
    await audit(c, req, 'employee.created', 'staff', sp.id, { name: b.full_name, designation: b.job_designation, branches: b.branch_ids });
    return { id: sp.id, employee_code: code, email: b.email, temp_password: b.password ? undefined : temp };
  }));
});

r.patch('/employees/:id', need('staff.manage'), async (req, res) => {
  const id = uuid.parse(req.params.id);
  const b = z.object({ full_name: z.string().min(2).max(120).optional(), phone: z.string().max(30).nullish(), bio: z.string().max(300).nullish(), job_designation: z.enum(DESIGNATIONS).optional(),
    status: z.enum(['active', 'suspended', 'deactivated']).optional(), branch_ids: z.array(uuid).min(1).optional() }).parse(req.body);
  res.json(await req.db(async (c) => {
    const e = (await c.query(`${LIST} WHERE sp.id = $1`, [id])).rows[0];
    if (!e) throw notFound('Employee not found.');
    if (e.is_owner) throw forbidden('The owner account cannot be changed here.');
    if (e.user_id === req.user.id && b.status && b.status !== 'active') throw forbidden('You cannot suspend your own account.');
    for (const br of e.branches || []) guardBranch(req, 'staff.manage', br.id);
    if (b.branch_ids) {
      for (const bid of b.branch_ids) guardBranch(req, 'staff.manage', bid);
      const added = b.branch_ids.filter((x) => !(e.branches || []).some((y) => y.id === x));
      await checkSeats(c, req, added, id);
      await c.query('DELETE FROM staff_branches WHERE staff_id = $1 AND NOT (branch_id = ANY($2))', [id, b.branch_ids]);
      for (const bid of added) await c.query('INSERT INTO staff_branches(tenant_id, staff_id, branch_id) VALUES ($1,$2,$3)', [req.tenant.id, id, bid]);
    }
    if (b.status === 'active' && e.status !== 'active') await checkSeats(c, req, (e.branches || []).map((x) => x.id), id);
    await c.query('UPDATE staff_profiles SET job_designation = COALESCE($2, job_designation), status = COALESCE($3, status), bio = COALESCE($4, bio) WHERE id = $1', [id, b.job_designation || null, b.status || null, b.bio === undefined ? null : b.bio]);
    if (b.full_name || b.phone !== undefined) await c.query('UPDATE users SET full_name = COALESCE($2, full_name), phone = COALESCE($3, phone) WHERE id = $1', [e.user_id, b.full_name || null, b.phone ?? null]);
    await audit(c, req, b.status ? `employee.${b.status}` : 'employee.updated', 'staff', id, { fields: Object.keys(b) });
    return { id, ok: true };
  }));
});

// replace the role assignments of an employee: [{ role_id, branch_ids }]
r.put('/employees/:id/roles', need('staff.role.assign'), async (req, res) => {
  const id = uuid.parse(req.params.id);
  const b = z.object({ assignments: z.array(z.object({ role_id: uuid, branch_ids: z.array(uuid).default([]) })).min(1) }).parse(req.body);
  res.json(await req.db(async (c) => {
    const e = (await c.query(`${LIST} WHERE sp.id = $1`, [id])).rows[0];
    if (!e) throw notFound('Employee not found.');
    if (e.is_owner) throw forbidden('The owner role cannot be changed.');
    if (e.user_id === req.user.id) throw forbidden('You cannot change your own roles.');
    await c.query('DELETE FROM user_role_assignments WHERE user_id = $1', [e.user_id]);
    for (const a of b.assignments) {
      const ids = a.branch_ids.length ? a.branch_ids : (e.branches || []).map((x) => x.id);
      await assignRole(c, req, e.user_id, a.role_id, ids);
    }
    await audit(c, req, 'role.assigned', 'user', e.user_id, { assignments: b.assignments });
    await notify(c, req.tenant.id, { userId: e.user_id, event: 'role_changed', message: 'Your access in the salon was updated.' });
    return { id, ok: true };
  }));
});

r.put('/employees/:id/services', need('staff.manage'), async (req, res) => {
  const id = uuid.parse(req.params.id);
  const b = z.object({ branch_id: uuid, service_ids: z.array(uuid), durations: z.record(z.string(), z.number().int().min(5).max(480)).optional() }).parse(req.body);
  guardBranch(req, 'staff.manage', b.branch_id);
  await req.db(async (c) => {
    await c.query('DELETE FROM staff_services WHERE staff_id = $1 AND branch_id = $2', [id, b.branch_id]);
    for (const sid of b.service_ids) await c.query('INSERT INTO staff_services(tenant_id, branch_id, staff_id, service_id, duration_override_min) VALUES ($1,$2,$3,$4,$5)', [req.tenant.id, b.branch_id, id, sid, b.durations?.[sid] || null]);
    await audit(c, req, 'employee.skills', 'staff', id, { branch: b.branch_id, count: b.service_ids.length });
  });
  res.json({ ok: true });
});

// ---------- shifts
r.put('/employees/:id/shifts', async (req, res) => {
  const id = uuid.parse(req.params.id);
  const b = z.object({ branch_id: uuid, shifts: z.array(z.object({ weekday: z.number().int().min(0).max(6), start: timeStr, end: timeStr, break_start: timeStr.nullish(), break_end: timeStr.nullish() })).max(14) }).parse(req.body);
  guardBranch(req, 'staff.schedule.manage', b.branch_id);
  await req.db(async (c) => {
    if (!(await c.query('SELECT 1 FROM staff_branches WHERE staff_id = $1 AND branch_id = $2', [id, b.branch_id])).rowCount) throw bad('Employee does not work at this branch.');
    for (const s of b.shifts) {
      if (s.end <= s.start) throw bad('Shift end must be after start.');
      const clash = await c.query('SELECT 1 FROM staff_shifts WHERE staff_id = $1 AND branch_id <> $2 AND weekday = $3 AND start_time < $5 AND end_time > $4', [id, b.branch_id, s.weekday, s.start, s.end]);
      if (clash.rowCount) throw conflict('This shift overlaps a shift at another branch.');
    }
    await c.query('DELETE FROM staff_shifts WHERE staff_id = $1 AND branch_id = $2', [id, b.branch_id]);
    for (const s of b.shifts) await c.query('INSERT INTO staff_shifts(tenant_id, branch_id, staff_id, weekday, start_time, end_time, break_start, break_end) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)', [req.tenant.id, b.branch_id, id, s.weekday, s.start, s.end, s.break_start || null, s.break_end || null]);
    await audit(c, req, 'shifts.updated', 'staff', id, { branch: b.branch_id });
  });
  res.json({ ok: true });
});

// ---------- time off and availability overrides
async function conflictingBookings(c, staffId, start, end) {
  return (await c.query(`SELECT b.id, b.start_at, cu.full_name AS customer FROM bookings b JOIN customers cu ON cu.id = b.customer_id
      WHERE b.professional_id = $1 AND b.status IN ('pending_payment','confirmed','checked_in','requested') AND b.end_at > $2 AND b.start_at < $3 ORDER BY b.start_at`, [staffId, start, end])).rows;
}
r.get('/time-off', async (req, res) => {
  const scope = req.access.branches('staff.schedule.manage');
  res.json((await req.db((c) => c.query(
    `SELECT t.id, t.staff_id, u.full_name, sp.job_designation, t.branch_id, t.start_at, t.end_at, t.reason, t.status FROM time_off t JOIN staff_profiles sp ON sp.id = t.staff_id JOIN users u ON u.id = sp.user_id
      WHERE t.end_at > now() - interval '7 days' AND (($1::uuid[] IS NULL AND $3) OR t.branch_id = ANY($1) OR t.staff_id = $2) ORDER BY t.start_at`, [scope, req.access.staffId, req.access.can('staff.schedule.manage')]))).rows);
});
r.post('/employees/:id/time-off', async (req, res) => {
  const id = uuid.parse(req.params.id);
  const b = z.object({ branch_id: uuid, start_at: z.string().datetime({ offset: true }), end_at: z.string().datetime({ offset: true }), reason: z.string().max(200).optional(), force: z.boolean().optional() }).parse(req.body);
  const own = req.access.staffId === id;
  if (!own) guardBranch(req, 'staff.schedule.manage', b.branch_id);
  if (new Date(b.end_at) <= new Date(b.start_at)) throw bad('End must be after start.');
  res.status(201).json(await req.db(async (c) => {
    const status = own && !req.access.can('staff.schedule.manage', b.branch_id) ? 'pending' : 'approved';
    if (status === 'approved') {
      const cl = await conflictingBookings(c, id, b.start_at, b.end_at);
      if (cl.length && !b.force) throw conflict(`${cl.length} booking(s) fall in this period. Reassign them first or confirm to continue.`, { code: 'HAS_BOOKINGS', bookings: cl });
    }
    const t = (await c.query('INSERT INTO time_off(tenant_id, branch_id, staff_id, start_at, end_at, reason, status) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *', [req.tenant.id, b.branch_id, id, b.start_at, b.end_at, b.reason || null, status])).rows[0];
    await audit(c, req, 'timeoff.created', 'staff', id, { status });
    return t;
  }));
});
r.patch('/time-off/:id', need('staff.schedule.manage'), async (req, res) => {
  const id = uuid.parse(req.params.id);
  const b = z.object({ status: z.enum(['approved', 'rejected']), force: z.boolean().optional() }).parse(req.body);
  res.json(await req.db(async (c) => {
    const t = (await c.query('SELECT * FROM time_off WHERE id = $1', [id])).rows[0];
    if (!t) throw notFound('Request not found.');
    guardBranch(req, 'staff.schedule.manage', t.branch_id);
    if (b.status === 'approved') {
      const cl = await conflictingBookings(c, t.staff_id, t.start_at, t.end_at);
      if (cl.length && !b.force) throw conflict(`${cl.length} booking(s) fall in this period.`, { code: 'HAS_BOOKINGS', bookings: cl });
    }
    await c.query('UPDATE time_off SET status = $2 WHERE id = $1', [id, b.status]);
    const u = (await c.query('SELECT user_id FROM staff_profiles WHERE id = $1', [t.staff_id])).rows[0];
    await notify(c, req.tenant.id, { userId: u.user_id, event: 'timeoff_' + b.status, message: `Your time-off request was ${b.status}.` });
    await audit(c, req, 'timeoff.' + b.status, 'time_off', id);
    return { id, status: b.status };
  }));
});
r.post('/employees/:id/overrides', async (req, res) => {
  const id = uuid.parse(req.params.id);
  const b = z.object({ branch_id: uuid, start_at: z.string().datetime({ offset: true }), end_at: z.string().datetime({ offset: true }), kind: z.enum(['block', 'extra']), reason: z.string().max(200).optional(), force: z.boolean().optional() }).parse(req.body);
  guardBranch(req, 'availability.override', b.branch_id);
  if (new Date(b.end_at) <= new Date(b.start_at)) throw bad('End must be after start.');
  res.status(201).json(await req.db(async (c) => {
    if (b.kind === 'block') {
      const cl = await conflictingBookings(c, id, b.start_at, b.end_at);
      if (cl.length && !b.force) throw conflict(`${cl.length} booking(s) fall in this period.`, { code: 'HAS_BOOKINGS', bookings: cl });
    }
    const o = (await c.query('INSERT INTO availability_overrides(tenant_id, branch_id, staff_id, start_at, end_at, kind, reason, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *', [req.tenant.id, b.branch_id, id, b.start_at, b.end_at, b.kind, b.reason || null, req.user.id])).rows[0];
    await audit(c, req, 'availability.override', 'staff', id, { kind: b.kind });
    return o;
  }));
});
r.delete('/overrides/:id', need('availability.override'), async (req, res) => {
  await req.db((c) => c.query('DELETE FROM availability_overrides WHERE id = $1', [uuid.parse(req.params.id)]));
  res.json({ ok: true });
});

// ---------- roles and permissions
r.get('/permissions', need('staff.role.assign', 'staff.manage'), async (req, res) => {
  const rows = (await req.db((c) => c.query('SELECT permission_key, module, description FROM permissions ORDER BY module, permission_key'))).rows;
  res.json(rows.map((p) => ({ ...p, grantable: req.access.can(p.permission_key) })));
});
r.get('/roles', need('staff.view', 'staff.role.assign'), async (req, res) => {
  res.json((await req.db((c) => c.query(
    `SELECT r.id, r.code, r.name, r.scope, r.is_system_role, (r.tenant_id IS NULL) AS is_template,
            (SELECT array_agg(p.permission_key ORDER BY p.permission_key) FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id WHERE rp.role_id = r.id) AS permissions,
            (SELECT count(DISTINCT ura.user_id) FROM user_role_assignments ura WHERE ura.role_id = r.id) AS users
       FROM roles r ORDER BY (r.tenant_id IS NOT NULL), r.name`))).rows);
});
const roleSchema = z.object({ name: z.string().min(2).max(60), scope: z.enum(['tenant', 'branch']).default('branch'), permissions: z.array(z.string()).min(1) });
async function setRolePerms(c, req, roleId, keys) {
  const perms = (await c.query('SELECT id, permission_key FROM permissions WHERE permission_key = ANY($1)', [keys])).rows;
  if (perms.length !== new Set(keys).size) throw bad('Unknown permission in the list.');
  const missing = perms.filter((p) => !req.access.can(p.permission_key) || (req.access.branches(p.permission_key) !== null && !req.access.isPlatform)).map((p) => p.permission_key);
  if (missing.length) throw new HttpError(403, 'You cannot grant permissions you do not hold yourself.', { code: 'PERMISSION_SAFETY', missing });
  await c.query('DELETE FROM role_permissions WHERE role_id = $1', [roleId]);
  for (const p of perms) await c.query('INSERT INTO role_permissions(role_id, permission_id) VALUES ($1,$2)', [roleId, p.id]);
}
r.post('/roles', need('staff.role.assign'), async (req, res) => {
  const b = roleSchema.parse(req.body);
  res.status(201).json(await req.db(async (c) => {
    const cap = CUSTOM_ROLE_CAP[req.tenant.features?.custom_roles] ?? 2;
    const n = (await c.query('SELECT count(*)::int n FROM roles WHERE tenant_id = $1', [req.tenant.id])).rows[0].n;
    if (n >= cap) throw new HttpError(409, `Your ${req.tenant.plan_name} plan allows ${cap} custom roles. Upgrade for more.`, { code: 'PLAN_LIMIT' });
    const code = 'custom_' + b.name.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 30) + '_' + crypto.randomBytes(2).toString('hex');
    const role = (await c.query('INSERT INTO roles(tenant_id, code, name, scope, is_system_role) VALUES ($1,$2,$3,$4,false) RETURNING id, code, name, scope', [req.tenant.id, code, b.name, b.scope])).rows[0];
    await setRolePerms(c, req, role.id, b.permissions);
    await audit(c, req, 'role.created', 'role', role.id, { name: b.name, permissions: b.permissions });
    return role;
  }));
});
r.put('/roles/:id', need('staff.role.assign'), async (req, res) => {
  const id = uuid.parse(req.params.id); const b = roleSchema.partial().parse(req.body);
  res.json(await req.db(async (c) => {
    const role = (await c.query('SELECT * FROM roles WHERE id = $1', [id])).rows[0];
    if (!role || role.tenant_id == null) throw forbidden('Role templates cannot be edited. Create a custom role instead.');
    if (b.name) await c.query('UPDATE roles SET name = $2 WHERE id = $1', [id, b.name]);
    if (b.permissions) await setRolePerms(c, req, id, b.permissions);
    await audit(c, req, 'role.updated', 'role', id, { permissions: b.permissions });
    return { id, ok: true };
  }));
});
r.delete('/roles/:id', need('staff.role.assign'), async (req, res) => {
  const id = uuid.parse(req.params.id);
  await req.db(async (c) => {
    const role = (await c.query('SELECT * FROM roles WHERE id = $1', [id])).rows[0];
    if (!role || role.tenant_id == null) throw forbidden('Role templates cannot be deleted.');
    if ((await c.query('SELECT 1 FROM user_role_assignments WHERE role_id = $1 LIMIT 1', [id])).rowCount) throw conflict('This role is still assigned to employees.');
    await c.query('DELETE FROM role_permissions WHERE role_id = $1', [id]);
    await c.query('DELETE FROM roles WHERE id = $1', [id]);
    await audit(c, req, 'role.deleted', 'role', id);
  });
  res.json({ ok: true });
});
module.exports = r;
