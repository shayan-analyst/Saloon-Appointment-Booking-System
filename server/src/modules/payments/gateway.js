// Mock payment gateway (Chapter 11: "mock gateway behind a payment interface").
// A real gateway only has to implement the same charge()/refund() shape.
let seq = 1000;
async function charge({ amount, method, token }) {
  if (token === 'tok_fail') return { ok: false, error: 'Payment was declined.' };
  return { ok: true, reference: `MOCK-${Date.now().toString(36)}-${++seq}`, amount, method };
}
async function refund({ amount }) { return { ok: true, reference: `MOCK-RF-${Date.now().toString(36)}-${++seq}`, amount }; }
module.exports = { charge, refund };
