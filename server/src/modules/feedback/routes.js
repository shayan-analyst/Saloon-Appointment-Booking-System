// Customer feedback after a completed visit; the salon sees ratings per barber (FR-FDB-01..03)
const router = require('express').Router();
const { z } = require('zod');
const { requireAuth, requireRole } = require('../../middleware/auth');
const { requireTenant } = require('../../middleware/tenant');
const { notFound, conflict, forbidden } = require('../../errors');
const A = require('../bookings/availability');

router.use(requireTenant, requireAuth);
const need = async (c) => { if (!(await A.salonContext(c)).features.feedback) throw forbidden('This salon\'s plan does not include customer feedback.'); };

router.post('/', requireRole('Customer'), async (req, res, next) => {
  try {
    const b = z.object({ booking_id: z.number().int().positive(), service_rating: z.number().int().min(1).max(5), barber_rating: z.number().int().min(1).max(5), comment: z.string().trim().max(500).optional() }).parse(req.body);
    const out = await req.db(async (c) => {
      await need(c);
      const bk = (await c.query('SELECT booking_id, customer_id, status FROM bookings WHERE booking_id=$1', [b.booking_id])).rows[0];
      if (!bk || bk.customer_id !== req.user.id) throw notFound('Booking not found.');
      if (bk.status !== 'Completed') throw conflict('You can rate a visit once it is completed.', { code: 'NOT_COMPLETED' });
      if ((await c.query('SELECT 1 FROM feedback WHERE booking_id=$1', [b.booking_id])).rowCount) throw conflict('You already rated this visit.', { code: 'ALREADY_RATED' });
      return (await c.query('INSERT INTO feedback(tenant_id,booking_id,service_rating,barber_rating,comment) VALUES ($1,$2,$3,$4,$5) RETURNING feedback_id', [req.tenantId, b.booking_id, b.service_rating, b.barber_rating, b.comment || null])).rows[0];
    });
    res.status(201).json({ feedback_id: out.feedback_id });
  } catch (e) { next(e); }
});
// which of my visits are already rated
router.get('/mine', requireRole('Customer'), async (req, res, next) => {
  try { res.json({ rated: await req.db(async (c) => (await c.query('SELECT f.booking_id FROM feedback f JOIN bookings b ON b.booking_id=f.booking_id WHERE b.customer_id=$1', [req.user.id])).rows.map((r) => r.booking_id)) }); } catch (e) { next(e); }
});
router.get('/', requireRole('Owner', 'Receptionist'), async (req, res, next) => {
  try {
    const out = await req.db(async (c) => {
      const rows = (await c.query(`SELECT f.feedback_id AS id, f.service_rating, f.barber_rating, f.comment, to_char(f.created_at,'YYYY-MM-DD') AS date, cu.name AS customer, ba.name AS barber, br.name AS branch
        FROM feedback f JOIN bookings b ON b.booking_id=f.booking_id JOIN users cu ON cu.user_id=b.customer_id JOIN users ba ON ba.user_id=b.barber_id JOIN branches br ON br.branch_id=b.branch_id ORDER BY f.feedback_id DESC LIMIT 100`)).rows;
      const perBarber = (await c.query(`SELECT ba.user_id AS id, ba.name, round(avg(f.barber_rating),1)::float AS avg_rating, count(*)::int AS n FROM feedback f JOIN bookings b ON b.booking_id=f.booking_id JOIN users ba ON ba.user_id=b.barber_id GROUP BY ba.user_id, ba.name ORDER BY avg(f.barber_rating) DESC`)).rows;
      const all = (await c.query('SELECT round(avg(service_rating),1)::float AS service, round(avg(barber_rating),1)::float AS barber, count(*)::int AS n FROM feedback')).rows[0];
      return { summary: all, per_barber: perBarber, feedback: rows };
    });
    res.json(out);
  } catch (e) { next(e); }
});
module.exports = router;
