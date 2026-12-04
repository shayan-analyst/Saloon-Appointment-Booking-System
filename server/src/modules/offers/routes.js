// Deals and offers: the Owner creates them, customers see the active ones, bookings pick them up (FR-OFF-01..03)
const router = require('express').Router();
const { z } = require('zod');
const { requireAuth, requireRole } = require('../../middleware/auth');
const { requireTenant } = require('../../middleware/tenant');
const { notFound, conflict } = require('../../errors');
const A = require('../bookings/availability');

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const body = z.object({ title: z.string().trim().min(3).max(80), description: z.string().max(300).optional(), code: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{3,20}$/, 'Use 3 to 20 letters or digits.').optional().or(z.literal('')),
  discount_type: z.enum(['percent', 'flat']), value: z.number().positive().max(1_000_000), min_amount: z.number().min(0).default(0), valid_from: date, valid_to: date })
  .refine((o) => o.valid_to >= o.valid_from, 'The end date must not be before the start date.').refine((o) => o.discount_type !== 'percent' || o.value <= 100, 'A percentage cannot be above 100.');
const dto = (o) => ({ id: o.offer_id, title: o.title, description: o.description, code: o.code, discount_type: o.discount_type, value: Number(o.value), min_amount: Number(o.min_amount), valid_from: o.vf, valid_to: o.vt, is_active: o.is_active });
const SEL = "SELECT *, to_char(valid_from,'YYYY-MM-DD') AS vf, to_char(valid_to,'YYYY-MM-DD') AS vt FROM offers";

router.use(requireTenant, requireAuth);
router.get('/', async (req, res, next) => {
  try {
    const rows = await req.db(async (c) => { const ctx = await A.salonContext(c); return (await c.query(`${SEL} ${req.user.role === 'Owner' ? '' : 'WHERE is_active AND $1::date BETWEEN valid_from AND valid_to'} ORDER BY offer_id DESC`, req.user.role === 'Owner' ? [] : [ctx.today])).rows; });
    res.json({ offers: rows.map(dto) });
  } catch (e) { next(e); }
});
router.post('/', requireRole('Owner'), async (req, res, next) => {
  try {
    const b = body.parse(req.body);
    const r = await req.db(async (c) => {
      if (b.code && (await c.query('SELECT 1 FROM offers WHERE upper(code)=upper($1)', [b.code])).rowCount) throw conflict('This offer code is already used.');
      const id = (await c.query('INSERT INTO offers(tenant_id,title,description,code,discount_type,value,min_amount,valid_from,valid_to) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING offer_id', [req.tenantId, b.title, b.description || null, b.code || null, b.discount_type, b.value, b.min_amount, b.valid_from, b.valid_to])).rows[0].offer_id;
      return (await c.query(`${SEL} WHERE offer_id=$1`, [id])).rows[0];
    });
    res.status(201).json({ offer: dto(r) });
  } catch (e) { next(e); }
});
const toggle = (active) => async (req, res, next) => {
  try {
    const id = z.coerce.number().int().positive().parse(req.params.id);
    const r = await req.db((c) => c.query('UPDATE offers SET is_active=$2 WHERE offer_id=$1 RETURNING offer_id', [id, active]));
    if (!r.rowCount) throw notFound('Offer not found.');
    res.status(204).end();
  } catch (e) { next(e); }
};
router.post('/:id/stop', requireRole('Owner'), toggle(false));
router.post('/:id/resume', requireRole('Owner'), toggle(true));
module.exports = router;
