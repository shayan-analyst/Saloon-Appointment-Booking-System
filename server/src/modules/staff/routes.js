// Staff and barber management. Only the Owner can enroll, edit and deactivate (FR-STF-01).
const router = require('express').Router();
const bcrypt = require('bcryptjs');
const { z } = require('zod');
const cfg = require('../../config');
const { requireAuth, requireRole } = require('../../middleware/auth');
const { requireTenant } = require('../../middleware/tenant');
const { bad, conflict, notFound } = require('../../errors');

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const day = z.object({ weekday: z.number().int().min(0).max(6), start_time: time, end_time: time, break_start: time.nullable().optional(), break_end: time.nullable().optional() })
  .refine((d) => d.end_time > d.start_time, 'End time must be after start time.')
  .refine((d) => (!d.break_start && !d.break_end) || (d.break_start && d.break_end && d.break_end > d.break_start && d.break_start >= d.start_time && d.break_end <= d.end_time), 'Break must sit inside the working shift.');
const staffBody = z.object({
  role: z.enum(['Receptionist', 'Barber']), name: z.string().trim().min(2).max(100), email: z.string().trim().email().max(120),
  phone: z.string().trim().min(7).max(20), password: z.string().min(8).max(72), device_user_id: z.string().trim().max(30).optional(), branch_id: z.number().int().positive().optional(),
  service_ids: z.array(z.number().int()).optional(), schedule: z.array(day).max(7).optional(),
});

async function assertBarberRoom(c, tid, extra = 1) {
  const r = await c.query(`SELECT p.max_barbers, p.name, (SELECT count(*) FROM users WHERE tenant_id=t.tenant_id AND role='Barber' AND status='Active')::int AS n
    FROM tenants t JOIN saas_plans p USING (plan_id) WHERE t.tenant_id=$1`, [tid]);
  const { max_barbers, name, n } = r.rows[0];
  if (n + extra > max_barbers) throw conflict(`The ${name} plan allows up to ${max_barbers} barbers. Upgrade the plan to add more.`, { code: 'PLAN_LIMIT' });
}
async function setServices(c, tid, barberId, ids) {
  const uniq = [...new Set(ids)];
  if (uniq.length) {
    const ok = await c.query('SELECT count(*)::int AS n FROM services WHERE service_id = ANY($1::int[])', [uniq]); // RLS limits this to the salon
    if (ok.rows[0].n !== uniq.length) throw bad('One or more services do not belong to this salon.');
  }
  await c.query('DELETE FROM barber_services WHERE barber_id=$1', [barberId]);
  for (const sid of uniq) await c.query('INSERT INTO barber_services(tenant_id,barber_id,service_id) VALUES ($1,$2,$3)', [tid, barberId, sid]);
}
async function setSchedule(c, tid, barberId, days) {
  if (new Set(days.map((d) => d.weekday)).size !== days.length) throw bad('Each weekday can appear only once.');
  await c.query('DELETE FROM work_schedules WHERE barber_id=$1', [barberId]);
  for (const d of days) await c.query('INSERT INTO work_schedules(tenant_id,barber_id,weekday,start_time,end_time,break_start,break_end) VALUES ($1,$2,$3,$4,$5,$6,$7)', [tid, barberId, d.weekday, d.start_time, d.end_time, d.break_start || null, d.break_end || null]);
}
async function branchFor(c, given) {
  const list = (await c.query('SELECT branch_id FROM branches WHERE is_active ORDER BY branch_id')).rows.map((r) => r.branch_id);
  if (given) { if (!list.includes(given)) throw bad('Branch not found.'); return given; }
  if (list.length === 1) return list[0];
  throw bad('Please choose the branch this person works at.', { code: 'BRANCH_REQUIRED' });
}
const dto = (u, services = [], schedule = []) => ({ id: u.user_id, role: u.role, branch_id: u.branch_id, name: u.name, email: u.email, phone: u.phone, status: u.status, device_user_id: u.device_user_id, service_ids: services, schedule });
async function fullStaff(c, where, params) {
  const users = (await c.query(`SELECT * FROM users WHERE role IN ('Receptionist','Barber') ${where} ORDER BY user_id`, params)).rows;
  const ids = users.map((u) => u.user_id);
  const sv = (await c.query('SELECT barber_id, service_id FROM barber_services WHERE barber_id = ANY($1::int[])', [ids])).rows;
  const sc = (await c.query("SELECT barber_id, weekday, to_char(start_time,'HH24:MI') AS start_time, to_char(end_time,'HH24:MI') AS end_time, to_char(break_start,'HH24:MI') AS break_start, to_char(break_end,'HH24:MI') AS break_end FROM work_schedules WHERE barber_id = ANY($1::int[]) ORDER BY weekday", [ids])).rows;
  return users.map((u) => dto(u, sv.filter((x) => x.barber_id === u.user_id).map((x) => x.service_id), sc.filter((x) => x.barber_id === u.user_id).map(({ barber_id, ...d }) => d)));
}

router.use(requireTenant, requireAuth);

// Customers and reception need to see who can be chosen; they get a reduced view (no contact data)
router.get('/barbers', requireRole('Owner', 'Receptionist', 'Customer'), async (req, res, next) => {
  try {
    const list = await req.db((c) => fullStaff(c, "AND role='Barber' AND status='Active'", []));
    res.json({ barbers: list.map((b) => ({ id: b.id, name: b.name, branch_id: b.branch_id, service_ids: b.service_ids })) });
  } catch (e) { next(e); }
});

router.use(requireRole('Owner'));
router.get('/', async (req, res, next) => {
  try { res.json({ staff: await req.db((c) => fullStaff(c, '', [])) }); } catch (e) { next(e); }
});
router.post('/', async (req, res, next) => {
  try {
    const b = staffBody.parse(req.body);
    const hash = await bcrypt.hash(b.password, cfg.bcryptRounds);
    const out = await req.db(async (c) => {
      const tid = req.tenantId;
      if (b.role === 'Barber') await assertBarberRoom(c, tid);
      const dup = await c.query('SELECT 1 FROM users WHERE lower(email)=lower($1) OR phone=$2', [b.email, b.phone]);
      if (dup.rowCount) throw conflict('Someone with this email or phone already exists.');
      const branchId = await branchFor(c, b.branch_id);
      const u = (await c.query('INSERT INTO users(tenant_id,branch_id,role,name,email,phone,password_hash,device_user_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *', [tid, branchId, b.role, b.name, b.email, b.phone, hash, b.device_user_id || null])).rows[0];
      if (b.role === 'Barber') { await setServices(c, tid, u.user_id, b.service_ids || []); await setSchedule(c, tid, u.user_id, b.schedule || []); }
      return (await fullStaff(c, 'AND user_id=$1', [u.user_id]))[0];
    });
    res.status(201).json({ staff: out });
  } catch (e) { next(e); }
});
const idOf = (req) => z.coerce.number().int().positive().parse(req.params.id);
async function mustBeStaff(c, id) {
  const u = (await c.query("SELECT * FROM users WHERE user_id=$1 AND role IN ('Receptionist','Barber')", [id])).rows[0];
  if (!u) throw notFound('Staff member not found.');
  return u;
}
router.patch('/:id', async (req, res, next) => {
  try {
    const id = idOf(req);
    const b = z.object({ name: z.string().trim().min(2).max(100), email: z.string().trim().email().max(120), phone: z.string().trim().min(7).max(20), device_user_id: z.string().trim().max(30).nullable(), status: z.enum(['Active', 'Inactive']), branch_id: z.number().int().positive() }).partial().parse(req.body);
    const out = await req.db(async (c) => {
      const u = await mustBeStaff(c, id);
      if (b.status === 'Active' && u.status !== 'Active' && u.role === 'Barber') await assertBarberRoom(c, req.tenantId);
      if (b.branch_id) await branchFor(c, b.branch_id);
      await c.query('UPDATE users SET branch_id=COALESCE($8,branch_id), name=COALESCE($2,name), email=COALESCE($3,email), phone=COALESCE($4,phone), device_user_id=CASE WHEN $5 THEN $6 ELSE device_user_id END, status=COALESCE($7,status) WHERE user_id=$1',
        [id, b.name, b.email, b.phone, 'device_user_id' in b, b.device_user_id ?? null, b.status, b.branch_id ?? null]);
      return (await fullStaff(c, 'AND user_id=$1', [id]))[0];
    });
    res.json({ staff: out });
  } catch (e) { next(e); }
});
router.post('/:id/deactivate', async (req, res, next) => {
  try {
    const id = idOf(req);
    await req.db(async (c) => { await mustBeStaff(c, id); await c.query("UPDATE users SET status='Inactive' WHERE user_id=$1", [id]); });
    res.status(204).end();
  } catch (e) { next(e); }
});
router.put('/:id/services', async (req, res, next) => {
  try {
    const id = idOf(req);
    const { service_ids } = z.object({ service_ids: z.array(z.number().int()) }).parse(req.body);
    await req.db(async (c) => { const u = await mustBeStaff(c, id); if (u.role !== 'Barber') throw bad('Only barbers have services.'); await setServices(c, req.tenantId, id, service_ids); });
    res.json({ service_ids });
  } catch (e) { next(e); }
});
router.put('/:id/schedule', async (req, res, next) => {
  try {
    const id = idOf(req);
    const { days } = z.object({ days: z.array(day).max(7) }).parse(req.body);
    await req.db(async (c) => { const u = await mustBeStaff(c, id); if (u.role !== 'Barber') throw bad('Only barbers have a work schedule.'); await setSchedule(c, req.tenantId, id, days); });
    res.json({ days });
  } catch (e) { next(e); }
});
router.post('/:id/days-off', async (req, res, next) => {
  try {
    const id = idOf(req);
    const b = z.object({ off_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), reason: z.string().trim().max(120).optional() }).parse(req.body);
    await req.db(async (c) => { await mustBeStaff(c, id); await c.query('INSERT INTO barber_days_off(tenant_id,barber_id,off_date,reason) VALUES ($1,$2,$3,$4) ON CONFLICT (barber_id, off_date) DO UPDATE SET reason=EXCLUDED.reason', [req.tenantId, id, b.off_date, b.reason || null]); });
    res.status(201).json({ off_date: b.off_date });
  } catch (e) { next(e); }
});
router.delete('/:id/days-off/:date', async (req, res, next) => {
  try {
    const id = idOf(req);
    const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).parse(req.params.date);
    const r = await req.db((c) => c.query('DELETE FROM barber_days_off WHERE barber_id=$1 AND off_date=$2', [id, date]));
    if (!r.rowCount) throw notFound('No such day off.');
    res.status(204).end();
  } catch (e) { next(e); }
});
module.exports = router;
