// Salon configuration: working hours, holidays and appointment policies (FR-TEN-01..05)
const router = require('express').Router();
const { z } = require('zod');
const { requireAuth, requireRole } = require('../../middleware/auth');
const { requireTenant } = require('../../middleware/tenant');
const { notFound } = require('../../errors');

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM (24 hour).');
const hoursBody = z.array(z.object({ weekday: z.number().int().min(0).max(6), is_closed: z.boolean().default(false), open_time: time.nullable().optional(), close_time: time.nullable().optional() })).length(7)
  .refine((a) => new Set(a.map((x) => x.weekday)).size === 7, 'Give each weekday exactly once.')
  .refine((a) => a.every((x) => x.is_closed || (x.open_time && x.close_time && x.close_time > x.open_time)), 'Open days need an opening time before the closing time.');
const policyBody = z.object({
  advance_required: z.boolean(), advance_percent: z.number().int().min(0).max(100), cancel_window_hrs: z.number().int().min(0).max(168),
  slot_hold_min: z.number().int().min(1).max(120), no_show_policy: z.enum(['advance_kept', 'advance_refunded', 'warning_only']),
});

// Opening hours are kept per branch; without a branch the salon's first active branch is used
async function pickBranch(c, given) {
  const list = (await c.query('SELECT branch_id, name FROM branches WHERE is_active ORDER BY branch_id')).rows;
  const b = given ? list.find((x) => x.branch_id === given) : list[0];
  if (!b) throw notFound('Branch not found.');
  return { branch: b, branches: list };
}
async function load(c, tid, branchGiven) {
  const s = (await c.query('SELECT * FROM tenant_settings WHERE tenant_id=$1', [tid])).rows[0];
  const { branch, branches } = await pickBranch(c, branchGiven);
  const h = (await c.query('SELECT weekday, to_char(open_time,\'HH24:MI\') AS open_time, to_char(close_time,\'HH24:MI\') AS close_time, is_closed FROM business_hours WHERE branch_id=$1 ORDER BY weekday', [branch.branch_id])).rows;
  const hol = (await c.query("SELECT holiday_id, to_char(holiday_date,'YYYY-MM-DD') AS holiday_date, label FROM holidays WHERE tenant_id=$1 ORDER BY holiday_date", [tid])).rows;
  return { policies: s, branch_id: branch.branch_id, branches, hours: h, holidays: hol };
}

router.use(requireTenant, requireAuth);
router.get('/', requireRole('Owner', 'Receptionist', 'Barber', 'Customer'), async (req, res, next) => {
  try { res.json(await req.db((c) => load(c, req.tenantId, z.coerce.number().int().optional().parse(req.query.branch_id)))); } catch (e) { next(e); }
});
router.put('/', requireRole('Owner'), async (req, res, next) => {
  try {
    const b = z.object({ policies: policyBody.optional(), hours: hoursBody.optional(), branch_id: z.number().int().positive().optional() }).parse(req.body);
    const out = await req.db(async (c) => {
      const tid = req.tenantId;
      if (b.policies) { const p = b.policies; await c.query('UPDATE tenant_settings SET advance_required=$2, advance_percent=$3, cancel_window_hrs=$4, slot_hold_min=$5, no_show_policy=$6 WHERE tenant_id=$1', [tid, p.advance_required, p.advance_percent, p.cancel_window_hrs, p.slot_hold_min, p.no_show_policy]); }
      const { branch } = await pickBranch(c, b.branch_id);
      if (b.hours) for (const h of b.hours) await c.query('UPDATE business_hours SET open_time=$3, close_time=$4, is_closed=$5 WHERE branch_id=$1 AND weekday=$2', [branch.branch_id, h.weekday, h.is_closed ? null : h.open_time, h.is_closed ? null : h.close_time, h.is_closed]);
      return load(c, tid, branch.branch_id);
    });
    res.json(out);
  } catch (e) { next(e); }
});
router.post('/holidays', requireRole('Owner'), async (req, res, next) => {
  try {
    const b = z.object({ holiday_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), label: z.string().trim().max(80).optional() }).parse(req.body);
    const r = await req.db((c) => c.query('INSERT INTO holidays(tenant_id, holiday_date, label) VALUES ($1,$2,$3) ON CONFLICT (tenant_id, holiday_date) DO UPDATE SET label=EXCLUDED.label RETURNING holiday_id', [req.tenantId, b.holiday_date, b.label || null]));
    res.status(201).json({ holiday_id: r.rows[0].holiday_id });
  } catch (e) { next(e); }
});
router.delete('/holidays/:id', requireRole('Owner'), async (req, res, next) => {
  try {
    const id = z.coerce.number().int().parse(req.params.id);
    const r = await req.db((c) => c.query('DELETE FROM holidays WHERE holiday_id=$1', [id]));
    if (!r.rowCount) throw notFound('Holiday not found.');
    res.status(204).end();
  } catch (e) { next(e); }
});
module.exports = router;
