// Defaults created when a salon is approved (SAS-05)
module.exports = {
  settings: { advance_required: false, advance_percent: 30, cancel_window_hrs: 2, slot_hold_min: 10, no_show_policy: 'advance_kept' },
  hours: [0, 1, 2, 3, 4, 5, 6].map((d) => ({ weekday: d, open_time: '10:00', close_time: '20:00', is_closed: d === 0 })),
  services: [
    { name: 'Haircut', duration_min: 30, price: 800, is_standard: true },
    { name: 'Beard trim', duration_min: 20, price: 400, is_standard: true },
    { name: 'Facial', duration_min: 45, price: 1500, is_standard: false },
  ],
  // Four official tiers, monthly and yearly (yearly = ten months). Table 9.3 of the report.
  membershipTiers: [
    { tier: 'Bronze', monthly: 2000, visits: 2, discount: 5, includes_premium: false, no_advance: false, benefits: '2 visits per month, 5% off other services' },
    { tier: 'Silver', monthly: 3500, visits: 4, discount: 10, includes_premium: false, no_advance: false, benefits: '4 visits per month, 10% off other services' },
    { tier: 'Gold', monthly: 5500, visits: 6, discount: 15, includes_premium: false, no_advance: true, benefits: '6 visits per month, 15% off other services, no advance payment' },
    { tier: 'Platinum', monthly: 8500, visits: null, discount: 20, includes_premium: true, no_advance: true, benefits: 'Unlimited visits, premium services included, 20% off, no advance payment' },
  ],
  bundleDiscount: { 1: 5, 3: 10, 12: 15 }, // custom package discount by number of months (Table 9.4)
};
