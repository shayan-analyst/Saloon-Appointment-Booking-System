// Defaults created when a salon is approved (SAS-05)
module.exports = {
  settings: { advance_required: false, advance_percent: 30, cancel_window_hrs: 2, slot_hold_min: 10, no_show_policy: 'advance_kept' },
  hours: [0, 1, 2, 3, 4, 5, 6].map((d) => ({ weekday: d, open_time: '10:00', close_time: '20:00', is_closed: d === 0 })),
  services: [
    { name: 'Haircut', duration_min: 30, price: 800 },
    { name: 'Beard trim', duration_min: 20, price: 400 },
    { name: 'Facial', duration_min: 45, price: 1500 },
  ],
};
