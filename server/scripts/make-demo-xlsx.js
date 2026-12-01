// Regenerates data/demo-data.xlsx (Appendix A of the report). Edit the workbook directly afterwards if you like.
const { writeWorkbook, FILE } = require('../src/db/demoData');
const plans = [
  { name: 'Free', monthly_price: 0, max_barbers: 2, features: JSON.stringify({ advance_payment: false, email_notifications: false, feedback: false, attendance: false, memberships: false, reports: false, sms: false }) },
  { name: 'Basic', monthly_price: 3000, max_barbers: 6, features: JSON.stringify({ advance_payment: true, email_notifications: true, feedback: true, attendance: false, memberships: false, reports: false, sms: false }) },
  { name: 'Premium', monthly_price: 7000, max_barbers: 9999, features: JSON.stringify({ advance_payment: true, email_notifications: true, feedback: true, attendance: true, memberships: true, reports: true, sms: true }) },
];
const salons = [
  { slug: 'salon-a', salon_name: 'Salon A', plan: 'Premium', advance_required: true, advance_percent: 30, cancel_window_hrs: 2, slot_hold_min: 10, no_show_policy: 'advance_kept' },
  { slug: 'salon-b', salon_name: 'Salon B', plan: 'Basic', advance_required: false, advance_percent: 30, cancel_window_hrs: 4, slot_hold_min: 15, no_show_policy: 'warning_only' },
];
const hours = [];
for (let d = 0; d < 7; d++) {
  hours.push({ slug: 'salon-a', weekday: d, open_time: '10:00', close_time: '21:00', is_closed: false });
  hours.push(d === 0 ? { slug: 'salon-b', weekday: d, open_time: null, close_time: null, is_closed: true } : { slug: 'salon-b', weekday: d, open_time: '11:00', close_time: '20:00', is_closed: false });
}
const svc = (slug, list) => list.map(([name, duration_min, price]) => ({ slug, name, duration_min, price }));
const services = [
  ...svc('salon-a', [['Haircut', 30, 800], ['Beard trim', 20, 400], ['Facial', 45, 1500], ['Hair colour', 60, 2500], ['Groom package', 120, 6000]]),
  ...svc('salon-b', [['Haircut', 30, 700], ['Beard trim', 20, 350], ['Facial', 45, 1300], ['Hair colour', 60, 2200], ['Groom package', 120, 5000]]),
];
const staff = [
  { slug: 'salon-a', role: 'Owner', name: 'Owner A', email: 'owner.a@salon-a.test', phone: '0301-1000001', skills: null, break_start: null, break_end: null },
  { slug: 'salon-a', role: 'Receptionist', name: 'Sana', email: 'sana@salon-a.test', phone: '0301-1000002', skills: null, break_start: null, break_end: null },
  { slug: 'salon-a', role: 'Barber', name: 'Ali', email: 'ali@salon-a.test', phone: '0301-1000003', skills: 'all', break_start: '14:00', break_end: '14:30' },
  { slug: 'salon-a', role: 'Barber', name: 'Bilal', email: 'bilal@salon-a.test', phone: '0301-1000004', skills: 'Haircut, Beard trim, Facial', break_start: '14:00', break_end: '14:30' },
  { slug: 'salon-a', role: 'Barber', name: 'Hamza', email: 'hamza@salon-a.test', phone: '0301-1000005', skills: 'Haircut, Beard trim, Hair colour', break_start: '14:00', break_end: '14:30' },
  { slug: 'salon-b', role: 'Owner', name: 'Owner B', email: 'owner.b@salon-b.test', phone: '0302-2000001', skills: null, break_start: null, break_end: null },
  { slug: 'salon-b', role: 'Barber', name: 'Imran', email: 'imran@salon-b.test', phone: '0302-2000002', skills: 'all', break_start: '14:00', break_end: '14:30' },
];
const customers = [
  { slug: 'salon-a', name: 'Customer A', email: 'salon-a.customer.a@example.test', phone: '0333-0000001-1' },
  { slug: 'salon-a', name: 'Customer B', email: 'salon-a.customer.b@example.test', phone: '0333-0000002-1' },
  { slug: 'salon-b', name: 'Customer A', email: 'salon-b.customer.a@example.test', phone: '0333-0000001-2' },
  { slug: 'salon-b', name: 'Customer B', email: 'salon-b.customer.b@example.test', phone: '0333-0000002-2' },
];
writeWorkbook({ plans, salons, hours, services, staff, customers }, FILE).then(() => console.log('wrote', FILE));
