// Branches of a salon. The Owner adds and edits them; everyone in the salon can read the list.
const router = require('express').Router();
const { z } = require('zod');
const defaults = require('../../db/defaults');
const { requireAuth, requireRole } = require('../../middleware/auth');
const { requireTenant } = require('../../middleware/tenant');
const { bad, conflict, notFound } = require('../../errors');

const body = z.object({ name: z.string().trim().min(2).max(80), address: z.string().trim().max(200).nullable().optional(), phone: z.string().trim().max(20).nullable().optional() });
const idOf = (req) => z.coerce.number().int().positive().parse(req.params.id);
const list = (c) => c.query(`SELECT b.branch_id AS id, b.name, b.address, b.phone, b.is_active,
    (SELECT count(*) FROM users u WHERE u.branch_id=b.branch_id AND u.status='Active' AND u.role='Barber')::int AS barbers,
    (SELECT count(*) FROM users u WHERE u.branch_id=b.branch_id AND u.status='Active' AND u.role='Receptionist')::int AS receptionists
  FROM branches b ORDER BY b.branch_id`);

router.use(requireTenant, requireAuth);
router.get('/', async (req, res, next) => {
  try { res.json({ branches: (await req.db(list)).rows }); } catch (e) { next(e); }
});
router.post('/', requireRole('Owner'), async (req, res, next) => {
  try {
    const b = body.parse(req.body);
    const out = await req.db(async (c) => {
      if ((await c.query('SELECT 1 FROM branches WHERE lower(name)=lower($1)', [b.name])).rowCount) throw conflict('A branch with this name already exists.');
      const r = (await c.query('INSERT INTO branches(tenant_id,name,address,phone) VALUES ($1,$2,$3,$4) RETURNING branch_id AS id, name, address, phone, is_active', [req.tenantId, b.name, b.address || null, b.phone || null])).rows[0];
      for (const h of defaults.hours) await c.query('INSERT INTO business_hours(tenant_id,branch_id,weekday,open_time,close_time,is_closed) VALUES ($1,$2,$3,$4,$5,$6)', [req.tenantId, r.id, h.weekday, h.is_closed ? null : h.open_time, h.is_closed ? null : h.close_time, h.is_closed]);
      return r;
    });
    res.status(201).json({ branch: out });
  } catch (e) { next(e); }
});
router.patch('/:id', requireRole('Owner'), async (req, res, next) => {
  try {
    const id = idOf(req);
    const b = body.partial().parse(req.body);
    const r = await req.db((c) => c.query('UPDATE branches SET name=COALESCE($2,name), address=COALESCE($3,address), phone=COALESCE($4,phone) WHERE branch_id=$1 RETURNING branch_id AS id, name, address, phone, is_active', [id, b.name, b.address, b.phone]));
    if (!r.rowCount) throw notFound('Branch not found.');
    res.json({ branch: r.rows[0] });
  } catch (e) { next(e); }
});
// Closing a branch is a soft delete: old bookings keep pointing at it
router.post('/:id/deactivate', requireRole('Owner'), async (req, res, next) => {
  try {
    const id = idOf(req);
    await req.db(async (c) => {
      const br = (await c.query('SELECT * FROM branches WHERE branch_id=$1', [id])).rows[0];
      if (!br) throw notFound('Branch not found.');
      if ((await c.query('SELECT count(*)::int AS n FROM branches WHERE is_active')).rows[0].n < 2) throw bad('A salon needs at least one active branch.');
      const staff = (await c.query("SELECT count(*)::int AS n FROM users WHERE branch_id=$1 AND status='Active'", [id])).rows[0].n;
      if (staff) throw conflict(`Move or deactivate the ${staff} active staff member(s) of this branch first.`);
      await c.query('UPDATE branches SET is_active=FALSE WHERE branch_id=$1', [id]);
    });
    res.status(204).end();
  } catch (e) { next(e); }
});
router.post('/:id/reactivate', requireRole('Owner'), async (req, res, next) => {
  try {
    const r = await req.db((c) => c.query('UPDATE branches SET is_active=TRUE WHERE branch_id=$1', [idOf(req)]));
    if (!r.rowCount) throw notFound('Branch not found.');
    res.status(204).end();
  } catch (e) { next(e); }
});
module.exports = router;
