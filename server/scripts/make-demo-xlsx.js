// Regenerates the two workbooks in /data. Edit them in Excel afterwards if you like.
//   demo-data.xlsx     : the real demo (Xypex Studio single branch, GroomSlots two branches, Super Owner)
//   test-fixture.xlsx  : small fixed data set used only by the automated tests
const path = require('path');
const { writeWorkbook, FILE } = require('../src/db/demoData');
const TEST_FILE = path.join(path.dirname(FILE), 'test-fixture.xlsx');

const plans = [
  { name: 'Free', monthly_price: 0, max_barbers: 2, features: JSON.stringify({ advance_payment: false, email_notifications: false, feedback: false, attendance: false, memberships: false, reports: false, sms: false }) },
  { name: 'Basic', monthly_price: 3000, max_barbers: 6, features: JSON.stringify({ advance_payment: true, email_notifications: true, feedback: true, attendance: false, memberships: false, reports: false, sms: false }) },
  { name: 'Premium', monthly_price: 7000, max_barbers: 9999, features: JSON.stringify({ advance_payment: true, email_notifications: true, feedback: true, attendance: true, memberships: true, reports: true, sms: true }) },
];
const week = (slug, branch, open, close, closedDays = []) => [0, 1, 2, 3, 4, 5, 6].map((d) => (closedDays.includes(d)
  ? { slug, branch, weekday: d, open_time: null, close_time: null, is_closed: true }
  : { slug, branch, weekday: d, open_time: open, close_time: close, is_closed: false }));
const svc = (slug, list) => list.map(([name, duration_min, price]) => ({ slug, name, duration_min, price }));
const person = (slug, role, name, email, phone, branch = null, skills = null) => ({ slug, role, name, email, phone, branch, skills, break_start: role === 'Barber' ? '14:00' : null, break_end: role === 'Barber' ? '14:30' : null });
const MENU = [['Haircut', 30, 800], ['Beard trim', 20, 400], ['Facial', 45, 1500], ['Hair colour', 60, 2500], ['Groom package', 120, 6000]];
const SKILLS_ALL = 'all', SKILLS_CUT = 'Haircut, Beard trim, Facial', SKILLS_COLOUR = 'Haircut, Beard trim, Hair colour';

// ---------- Demo ----------
const demo = {
  plans,
  admin: [{ name: 'Super Owner', email: 'superowner@groomslots.com', phone: '0300-0000000' }],
  salons: [
    { slug: 'xypex-studio', salon_name: 'Xypex Studio', plan: 'Premium', advance_required: true, advance_percent: 30, cancel_window_hrs: 2, slot_hold_min: 10, no_show_policy: 'advance_kept' },
    { slug: 'groomslots', salon_name: 'GroomSlots', plan: 'Premium', advance_required: false, advance_percent: 30, cancel_window_hrs: 2, slot_hold_min: 10, no_show_policy: 'warning_only' },
  ],
  branches: [
    { slug: 'xypex-studio', branch: 'Main Branch', address: 'Karachi', phone: '0311-1000000' },
    { slug: 'groomslots', branch: 'Main Branch', address: 'Karachi, main outlet', phone: '0312-2000000' },
    { slug: 'groomslots', branch: 'City Branch', address: 'Karachi, city outlet', phone: '0312-2000001' },
  ],
  hours: [...week('xypex-studio', 'Main Branch', '10:00', '21:00'), ...week('groomslots', 'Main Branch', '10:00', '21:00'), ...week('groomslots', 'City Branch', '11:00', '20:00', [0])],
  services: [...svc('xypex-studio', MENU), ...svc('groomslots', MENU)],
  staff: [
    person('xypex-studio', 'Owner', 'Xypex Owner', 'owner@xypexstudio.com', '0311-1000001'),
    person('xypex-studio', 'Receptionist', 'Sana Malik', 'reception@xypexstudio.com', '0311-1000002', 'Main Branch'),
    person('xypex-studio', 'Barber', 'Ahsan Raza', 'barber1@xypexstudio.com', '0311-1000003', 'Main Branch', SKILLS_ALL),
    person('xypex-studio', 'Barber', 'Danish Iqbal', 'barber2@xypexstudio.com', '0311-1000004', 'Main Branch', SKILLS_CUT),
    person('xypex-studio', 'Barber', 'Faisal Khan', 'barber3@xypexstudio.com', '0311-1000005', 'Main Branch', SKILLS_COLOUR),
    person('groomslots', 'Owner', 'GroomSlots Owner', 'owner@groomslots.com', '0312-2000001'),
    person('groomslots', 'Receptionist', 'Hina Aslam', 'reception.main@groomslots.com', '0312-2000002', 'Main Branch'),
    person('groomslots', 'Receptionist', 'Maria Tariq', 'reception.city@groomslots.com', '0312-2000003', 'City Branch'),
    person('groomslots', 'Barber', 'Ali Hassan', 'barber1@groomslots.com', '0312-2000004', 'Main Branch', SKILLS_ALL),
    person('groomslots', 'Barber', 'Bilal Ahmed', 'barber2@groomslots.com', '0312-2000005', 'Main Branch', SKILLS_CUT),
    person('groomslots', 'Barber', 'Hamza Sheikh', 'barber3@groomslots.com', '0312-2000006', 'Main Branch', SKILLS_COLOUR),
    person('groomslots', 'Barber', 'Imran Qureshi', 'barber4@groomslots.com', '0312-2000007', 'City Branch', SKILLS_ALL),
    person('groomslots', 'Barber', 'Kamran Butt', 'barber5@groomslots.com', '0312-2000008', 'City Branch', SKILLS_CUT),
  ],
  customers: [1, 2, 3].map((n) => ({ slug: 'xypex-studio', name: `Xypex Customer ${n}`, email: `customer${n}@xypexstudio.com`, phone: `0333-100000${n}` }))
    .concat([1, 2, 3, 4].map((n) => ({ slug: 'groomslots', name: `GroomSlots Customer ${n}`, email: `customer${n}@groomslots.com`, phone: `0333-200000${n}` }))),
  // day_offset counts from the day the seed runs (salon-local); paid is the amount already received
  bookings: [
    { slug: 'xypex-studio', customer: 'customer1@xypexstudio.com', barber: 'barber1@xypexstudio.com', services: 'Haircut', day_offset: -1, start: '11:00', status: 'Completed', paid: 800, method: 'cash', source: 'walk_in' },
    { slug: 'xypex-studio', customer: 'customer2@xypexstudio.com', barber: 'barber2@xypexstudio.com', services: 'Haircut, Beard trim', day_offset: 1, start: '12:00', status: 'Confirmed', paid: 360, method: 'online', source: 'online' },
    { slug: 'xypex-studio', customer: 'customer3@xypexstudio.com', barber: 'barber3@xypexstudio.com', services: 'Facial', day_offset: 2, start: '15:00', status: 'Confirmed', paid: 450, method: 'online', source: 'online' },
    { slug: 'groomslots', customer: 'customer1@groomslots.com', barber: 'barber1@groomslots.com', services: 'Haircut', day_offset: -1, start: '12:00', status: 'Completed', paid: 800, method: 'cash', source: 'walk_in' },
    { slug: 'groomslots', customer: 'customer2@groomslots.com', barber: 'barber4@groomslots.com', services: 'Beard trim', day_offset: 1, start: '13:00', status: 'Confirmed', paid: 0, method: 'cash', source: 'online' },
    { slug: 'groomslots', customer: 'customer3@groomslots.com', barber: 'barber2@groomslots.com', services: 'Haircut, Facial', day_offset: 2, start: '16:00', status: 'Confirmed', paid: 0, method: 'cash', source: 'online' },
  ],
};

// ---------- Test fixture (unchanged ids and names so the 63 tests stay readable) ----------
const T = (slug, n) => `${slug}`;
const fixture = {
  plans,
  admin: [{ name: 'Platform Admin', email: 'admin@groomslot.test', phone: '0300-0000000' }],
  salons: [
    { slug: 'salon-a', salon_name: 'Salon A', plan: 'Premium', advance_required: true, advance_percent: 30, cancel_window_hrs: 2, slot_hold_min: 10, no_show_policy: 'advance_kept' },
    { slug: 'salon-b', salon_name: 'Salon B', plan: 'Basic', advance_required: false, advance_percent: 30, cancel_window_hrs: 4, slot_hold_min: 15, no_show_policy: 'warning_only' },
  ],
  branches: [{ slug: 'salon-a', branch: 'Main Branch', address: null, phone: null }, { slug: 'salon-b', branch: 'Main Branch', address: null, phone: null }],
  hours: [...week('salon-a', 'Main Branch', '10:00', '21:00'), ...week('salon-b', 'Main Branch', '11:00', '20:00', [0])],
  services: [...svc('salon-a', MENU), ...svc('salon-b', [['Haircut', 30, 700], ['Beard trim', 20, 350], ['Facial', 45, 1300], ['Hair colour', 60, 2200], ['Groom package', 120, 5000]])],
  staff: [
    person('salon-a', 'Owner', 'Owner A', 'owner.a@salon-a.test', '0301-1000001'),
    person('salon-a', 'Receptionist', 'Sana', 'sana@salon-a.test', '0301-1000002', 'Main Branch'),
    person('salon-a', 'Barber', 'Ali', 'ali@salon-a.test', '0301-1000003', 'Main Branch', SKILLS_ALL),
    person('salon-a', 'Barber', 'Bilal', 'bilal@salon-a.test', '0301-1000004', 'Main Branch', SKILLS_CUT),
    person('salon-a', 'Barber', 'Hamza', 'hamza@salon-a.test', '0301-1000005', 'Main Branch', SKILLS_COLOUR),
    person('salon-b', 'Owner', 'Owner B', 'owner.b@salon-b.test', '0302-2000001'),
    person('salon-b', 'Barber', 'Imran', 'imran@salon-b.test', '0302-2000002', 'Main Branch', SKILLS_ALL),
  ],
  customers: [
    { slug: 'salon-a', name: 'Customer A', email: 'salon-a.customer.a@example.test', phone: '0333-0000001-1' },
    { slug: 'salon-a', name: 'Customer B', email: 'salon-a.customer.b@example.test', phone: '0333-0000002-1' },
    { slug: 'salon-b', name: 'Customer A', email: 'salon-b.customer.a@example.test', phone: '0333-0000001-2' },
    { slug: 'salon-b', name: 'Customer B', email: 'salon-b.customer.b@example.test', phone: '0333-0000002-2' },
  ],
  bookings: [],
};
(async () => {
  await writeWorkbook(demo, FILE);
  await writeWorkbook({ ...fixture, bookings: [{ slug: '', customer: '', barber: '', services: '', day_offset: 0, start: '', status: '', paid: 0, method: '', source: '' }] }, TEST_FILE);
  console.log('wrote', FILE, 'and', TEST_FILE);
})();
