const { api, login, PW } = require('./helpers');

const D = (n) => `2034-06-${String(n).padStart(2, '0')}`;
const A = (method, url, o = {}) => api(method, url, { tenant: 'salon-a', ...o });
let owner, sana, svc = {}, seq = 0;

async function newCustomer(name) {
  seq += 1;
  const r = await A('post', '/api/auth/register', { body: { name, email: `pk${seq}@pkg.test`, phone: `0345-77000${seq}${seq}`, password: PW } });
  expect(r.status).toBe(201);
  return { token: r.body.token, id: r.body.user.id };
}
const book = (token, services, date, time, extra = {}) => A('post', '/api/bookings', { token, body: { service_ids: services, date, time, barber_id: 'auto', ...extra } });

beforeAll(async () => {
  owner = await login('salon-a', 'owner.a@salon-a.test');
  sana = await login('salon-a', 'sana@salon-a.test');
  svc = Object.fromEntries((await A('get', '/api/services', { token: owner })).body.services.map((s) => [s.name, s.id]));
});

describe('offers and deals (FR-OFF)', () => {
  test('owner creates an automatic deal and a code deal; customer sees them', async () => {
    const auto = await A('post', '/api/offers', { token: owner, body: { title: 'Facial week', description: 'Rs 300 off', discount_type: 'flat', value: 300, min_amount: 1500, valid_from: '2020-01-01', valid_to: '2099-01-01' } });
    expect(auto.status).toBe(201);
    const code = await A('post', '/api/offers', { token: owner, body: { title: 'Half price test', code: 'half50', discount_type: 'percent', value: 50, valid_from: '2020-01-01', valid_to: '2099-01-01' } });
    expect(code.status).toBe(201);
    expect(code.body.offer.code).toBe('HALF50');
    expect((await A('post', '/api/offers', { token: owner, body: { title: 'Duplicate code', code: 'HALF50', discount_type: 'percent', value: 5, valid_from: '2020-01-01', valid_to: '2099-01-01' } })).status).toBe(409);
    expect((await A('post', '/api/offers', { token: owner, body: { title: 'Bad percent', discount_type: 'percent', value: 150, valid_from: '2020-01-01', valid_to: '2099-01-01' } })).status).toBe(400);
    const cu = await newCustomer('Offer Seeker');
    expect((await A('get', '/api/offers', { token: cu.token })).body.offers.length).toBeGreaterThanOrEqual(2);
    expect((await A('post', '/api/offers', { token: cu.token, body: { title: 'Nope', discount_type: 'flat', value: 5, valid_from: '2020-01-01', valid_to: '2099-01-01' } })).status).toBe(403);
    expect((await api('get', '/api/offers', { token: await login('salon-b', 'owner.b@salon-b.test'), tenant: 'salon-b' })).body.offers).toEqual([]); // another salon sees nothing
  });

  test('price preview and booking apply the best offer; bad codes are refused', async () => {
    const cu = await newCustomer('Quote Person');
    const q1 = await A('post', '/api/bookings/quote', { token: cu.token, body: { service_ids: [svc.Facial] } });
    expect(q1.body).toMatchObject({ subtotal: 1500, discount: 300, total: 1200, kind: 'offer' }); // automatic deal
    const q2 = await A('post', '/api/bookings/quote', { token: cu.token, body: { service_ids: [svc.Facial], offer_code: 'half50' } });
    expect(q2.body).toMatchObject({ total: 750, kind: 'offer' });
    expect((await A('post', '/api/bookings/quote', { token: cu.token, body: { service_ids: [svc.Facial], offer_code: 'NOSUCH' } })).status).toBe(400);
    const b = await book(cu.token, [svc.Facial], D(1), '12:00', { offer_code: 'HALF50' });
    expect(b.status).toBe(201);
    expect(b.body.booking.total_amount).toBe(750);
    expect(b.body.pricing).toMatchObject({ subtotal: 1500, discount: 750 });
    expect(b.body.advance_due).toBe(225); // 30% of the discounted total
    const bill = await A('get', `/api/bookings/${b.body.booking.id}/bill`, { token: cu.token });
    expect(bill.body.total).toBe(750);
  });
});

describe('membership packages (FR-MEM)', () => {
  test('default tiers exist, owner can edit one, a plan without the feature has none', async () => {
    const plans = (await A('get', '/api/memberships/plans', { token: owner })).body.plans;
    expect(plans.length).toBe(8);
    expect(plans.find((p) => p.tier === 'Silver' && p.billing_cycle === 'monthly')).toMatchObject({ price: 3500, visits_included: 4, discount_percent: 10 });
    expect(plans.find((p) => p.tier === 'Silver' && p.billing_cycle === 'yearly').price).toBe(35000);
    const gold = plans.find((p) => p.tier === 'Gold' && p.billing_cycle === 'monthly');
    expect((await A('patch', `/api/memberships/plans/${gold.id}`, { token: owner, body: { price: 5600 } })).body.plan.price).toBe(5600);
    await A('patch', `/api/memberships/plans/${gold.id}`, { token: owner, body: { price: 5500 } });
    expect((await A('patch', `/api/memberships/plans/${gold.id}`, { token: sana, body: { price: 1 } })).status).toBe(403);
    const b = await api('get', '/api/memberships/plans', { token: await login('salon-b', 'owner.b@salon-b.test'), tenant: 'salon-b' });
    expect(b.body.plans).toEqual([]); // Basic plan has no memberships
  });

  test('Silver member: haircut is covered, no advance needed, visit is used and returned on cancel', async () => {
    const cu = await newCustomer('Silver Member');
    const silver = (await A('get', '/api/memberships/plans', { token: cu.token })).body.plans.find((p) => p.tier === 'Silver' && p.billing_cycle === 'monthly');
    const buy = await A('post', '/api/memberships/buy', { token: cu.token, body: { plan_id: silver.id } });
    expect(buy.status).toBe(201);
    expect((await A('post', '/api/memberships/buy', { token: cu.token, body: { plan_id: silver.id } })).status).toBe(409);
    const mine = (await A('get', '/api/memberships/mine', { token: cu.token })).body.membership;
    expect(mine).toMatchObject({ tier: 'Silver', visits_left: 4, discount_percent: 10 });
    const b = await book(cu.token, [svc.Haircut], D(2), '12:00');
    expect(b.status).toBe(201);
    expect(b.body.booking).toMatchObject({ status: 'Confirmed', total_amount: 0 }); // salon needs an advance, but nothing is payable
    expect(b.body.booking.services[0].covered_by_package).toBe(true);
    expect((await A('get', '/api/memberships/mine', { token: cu.token })).body.membership.visits_left).toBe(3);
    // facial is not a standard service: 10% member discount; deal of Rs 300 is cheaper than 150, so the deal wins and the package is not used
    const q = (await A('post', '/api/bookings/quote', { token: cu.token, body: { service_ids: [svc.Facial] } })).body;
    expect(q).toMatchObject({ total: 1200, kind: 'offer' });
    // haircut + facial: package covers the haircut and gives 10% on the facial (800 free + 1350 = 1350) which beats the deal
    const mix = (await A('post', '/api/bookings/quote', { token: cu.token, body: { service_ids: [svc.Haircut, svc.Facial] } })).body;
    expect(mix).toMatchObject({ total: 1350, kind: 'membership' });
    const cancel = await A('post', `/api/bookings/${b.body.booking.id}/cancel`, { token: cu.token });
    expect(cancel.status).toBe(200);
    expect((await A('get', '/api/memberships/mine', { token: cu.token })).body.membership.visits_left).toBe(4);
  });

  test('visits run out, then only the discount applies', async () => {
    const cu = await newCustomer('Bronze Member');
    const bronze = (await A('get', '/api/memberships/plans', { token: cu.token })).body.plans.find((p) => p.tier === 'Bronze' && p.billing_cycle === 'monthly');
    await A('post', '/api/memberships/buy', { token: cu.token, body: { plan_id: bronze.id } });
    for (const [i, t] of ['10:00', '11:00'].entries()) expect((await book(cu.token, [svc.Haircut], D(3 + i), t)).body.booking.total_amount).toBe(0);
    expect((await A('get', '/api/memberships/mine', { token: cu.token })).body.membership.visits_left).toBe(0);
    const third = await book(cu.token, [svc['Beard trim']], D(5), '10:00');
    expect(third.body.booking.total_amount).toBe(380); // 400 less 5%
  });

  test('Gold member skips the advance on a paid booking; custom package is priced and used', async () => {
    const cu = await newCustomer('Gold Member');
    const gold = (await A('get', '/api/memberships/plans', { token: cu.token })).body.plans.find((p) => p.tier === 'Gold' && p.billing_cycle === 'monthly');
    await A('post', '/api/memberships/buy', { token: cu.token, body: { plan_id: gold.id } });
    const b = await book(cu.token, [svc['Hair colour']], D(6), '12:00');
    expect(b.body.booking.status).toBe('Confirmed'); // advance not needed for Gold
    expect(b.body.booking.total_amount).toBe(2125); // 2500 less 15%
    expect(b.body.advance_due).toBe(0);

    const custom = { items: [{ service_id: svc.Haircut, quantity: 4 }, { service_id: svc['Beard trim'], quantity: 4 }, { service_id: svc.Facial, quantity: 1 }], months: 3 };
    const quote = await A('post', '/api/memberships/custom/quote', { token: cu.token, body: custom });
    expect(quote.body).toMatchObject({ per_month: 6300, gross: 18900, bundle_discount_percent: 10, price: 17010 });
    expect((await A('post', '/api/memberships/custom/quote', { token: cu.token, body: { ...custom, months: 5 } })).status).toBe(400);

    const cu2 = await newCustomer('Custom Member');
    expect((await A('post', '/api/memberships/buy', { token: cu2.token, body: { custom } })).status).toBe(201);
    const mine = (await A('get', '/api/memberships/mine', { token: cu2.token })).body.membership;
    expect(mine.tier).toBe('Custom');
    expect(mine.items.find((i) => i.name === 'Facial').quantity).toBe(3);
    const cb = await book(cu2.token, [svc.Facial], D(7), '12:00');
    expect(cb.body.booking.total_amount).toBe(0); // covered by the custom package
    expect((await A('get', '/api/memberships/mine', { token: cu2.token })).body.membership.items.find((i) => i.name === 'Facial').quantity).toBe(2);
  });

  test('reception sells a package at the counter and the owner sees members and usage', async () => {
    const cu = await newCustomer('Counter Buyer');
    const found = (await A('get', `/api/customers?q=${encodeURIComponent('Counter Buyer')}`, { token: sana })).body.customers;
    expect(found.length).toBe(1);
    const plan = (await A('get', '/api/memberships/plans', { token: sana })).body.plans.find((p) => p.tier === 'Silver' && p.billing_cycle === 'monthly');
    expect((await A('post', '/api/memberships/buy', { token: sana, body: { plan_id: plan.id, customer_id: cu.id, method: 'cash' } })).status).toBe(201);
    const members = (await A('get', '/api/memberships', { token: owner })).body.members;
    expect(members.find((m) => m.name === 'Counter Buyer')).toMatchObject({ tier: 'Silver', visits_left: 4, visits_used: 0 });
    expect((await A('get', '/api/memberships', { token: cu.token })).status).toBe(403);
  });
});
