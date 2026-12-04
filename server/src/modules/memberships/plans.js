// Creates the four default tiers (monthly + yearly) for a salon
const defaults = require('../../db/defaults');
async function seedPlans(c, tenantId) {
  for (const t of defaults.membershipTiers) {
    for (const [cycle, price] of [['monthly', t.monthly], ['yearly', t.monthly * 10]]) {
      await c.query('INSERT INTO membership_plans(tenant_id,tier,billing_cycle,price,visits_included,discount_percent,benefits,includes_premium,no_advance) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
        [tenantId, t.tier, cycle, price, t.visits == null ? null : (cycle === 'yearly' ? t.visits * 12 : t.visits), t.discount, t.benefits, t.includes_premium, t.no_advance]);
    }
  }
}
module.exports = { seedPlans };
