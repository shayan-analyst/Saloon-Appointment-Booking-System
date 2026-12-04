// Service catalogue (FR-SRV-01..03). Barbers never receive prices (FR-SRV-03, FR-BRB-04).
const router = require('express').Router();
const publicRouter = require('express').Router();
const { z } = require('zod');
const { requireAuth, requireRole } = require('../../middleware/auth');
const { requireTenant } = require('../../middleware/tenant');
const { notFound } = require('../../errors');

const body = z.object({ name: z.string().trim().min(2).max(80), duration_min: z.number().int().min(5).max(480), price: z.number().min(0).max(1_000_000), is_standard: z.boolean().optional() });
const toDto = (row, role) => {
  const o = { id: row.service_id, name: row.name, duration_min: row.duration_min, is_active: row.is_active, is_standard: row.is_standard };
  if (role !== 'Barber') o.price = Number(row.price);
  return o;
};

// Browsing before login: the salon page and booking screen need the menu (FR-SRV-02)
publicRouter.get('/salon', requireTenant, async (req, res, next) => {
  try {
    const { withTenant } = require('../../db/pool');
    const out = await withTenant(req.tenant.id, async (c) => ({
      services: (await c.query('SELECT * FROM services WHERE is_active ORDER BY service_id')).rows.map((r) => toDto(r, 'Customer')),
      branches: (await c.query("SELECT branch_id AS id, name, address, phone FROM branches WHERE is_active ORDER BY branch_id")).rows,
      hours: (await c.query("SELECT bh.branch_id, bh.weekday, to_char(bh.open_time,'HH24:MI') AS open_time, to_char(bh.close_time,'HH24:MI') AS close_time, bh.is_closed FROM business_hours bh JOIN branches b ON b.branch_id=bh.branch_id AND b.is_active ORDER BY bh.branch_id, bh.weekday")).rows,
    }));
    res.json({ salon: { name: req.tenant.name, slug: req.tenant.slug }, ...out });
  } catch (e) { next(e); }
});

router.use(requireTenant, requireAuth);
router.get('/', async (req, res, next) => {
  try {
    const all = req.query.all === '1' && req.user.role === 'Owner';
    const r = await req.db((c) => c.query(`SELECT * FROM services ${all ? '' : 'WHERE is_active'} ORDER BY service_id`));
    res.json({ services: r.rows.map((x) => toDto(x, req.user.role)) });
  } catch (e) { next(e); }
});
router.post('/', requireRole('Owner'), async (req, res, next) => {
  try {
    const b = body.parse(req.body);
    const r = await req.db((c) => c.query('INSERT INTO services(tenant_id,name,duration_min,price,is_standard) VALUES ($1,$2,$3,$4,$5) RETURNING *', [req.tenantId, b.name, b.duration_min, b.price, !!b.is_standard]));
    res.status(201).json({ service: toDto(r.rows[0], 'Owner') });
  } catch (e) { next(e); }
});
router.patch('/:id', requireRole('Owner'), async (req, res, next) => {
  try {
    const id = z.coerce.number().int().parse(req.params.id);
    const b = body.partial().extend({ is_active: z.boolean().optional() }).parse(req.body);
    const r = await req.db((c) => c.query('UPDATE services SET name=COALESCE($2,name), duration_min=COALESCE($3,duration_min), price=COALESCE($4,price), is_active=COALESCE($5,is_active), is_standard=COALESCE($6,is_standard) WHERE service_id=$1 RETURNING *', [id, b.name, b.duration_min, b.price, b.is_active, b.is_standard]));
    if (!r.rowCount) throw notFound('Service not found.');
    res.json({ service: toDto(r.rows[0], 'Owner') });
  } catch (e) { next(e); }
});
// Soft delete: old bookings still point at the service
router.delete('/:id', requireRole('Owner'), async (req, res, next) => {
  try {
    const id = z.coerce.number().int().parse(req.params.id);
    const r = await req.db((c) => c.query('UPDATE services SET is_active=FALSE WHERE service_id=$1', [id]));
    if (!r.rowCount) throw notFound('Service not found.');
    res.status(204).end();
  } catch (e) { next(e); }
});
module.exports = { router, publicRouter };
