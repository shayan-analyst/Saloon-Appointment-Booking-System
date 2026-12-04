// Customer lookup for the counter: reception finds a customer by name or phone to sell a package or book (FR-WLK-02)
const router = require('express').Router();
const { requireAuth, requireRole } = require('../../middleware/auth');
const { requireTenant } = require('../../middleware/tenant');
router.use(requireTenant, requireAuth, requireRole('Owner', 'Receptionist'));
router.get('/', async (req, res, next) => {
  try {
    const q = `%${String(req.query.q || '').trim()}%`;
    const rows = await req.db((c) => c.query(`SELECT user_id AS id, name, phone, email FROM users WHERE role='Customer' AND (name ILIKE $1 OR phone ILIKE $1 OR email ILIKE $1) ORDER BY name LIMIT 20`, [q]));
    res.json({ customers: rows.rows });
  } catch (e) { next(e); }
});
module.exports = router;
