const { z } = require('zod');
const TZ_OFFSET = '+05:00'; // Asia/Karachi has no daylight saving; all branches are in Pakistan
const uuid = z.string().uuid();
const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const timeStr = z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/, 'Use HH:MM');
const toDate = (d, t) => new Date(`${d}T${t.length === 5 ? t + ':00' : t}${TZ_OFFSET}`);
const localDate = (ts) => new Date(new Date(ts).getTime() + 5 * 3600e3).toISOString().slice(0, 10);
const localMinutes = (ts) => { const d = new Date(new Date(ts).getTime() + 5 * 3600e3); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
const weekdayOf = (d) => new Date(d + 'T00:00:00Z').getUTCDay();
const hm = (t) => { const [h, m] = String(t).split(':'); return parseInt(h, 10) * 60 + parseInt(m, 10); };
const addMin = (d, m) => new Date(d.getTime() + m * 60000);
const todayLocal = () => localDate(new Date());

async function audit(c, req, action, targetType, targetId, metadata = {}) {
  await c.query('INSERT INTO audit_logs(tenant_id, actor_id, action, target_type, target_id, metadata) VALUES ($1,$2,$3,$4,$5,$6)',
    [req.tenant ? req.tenant.id : null, req.user.id, action, targetType, targetId == null ? null : String(targetId), metadata]);
}
async function notify(c, tenantId, { userId = null, customerId = null, bookingId = null, event, message, channel = 'in_app' }) {
  if (!userId && !customerId) return;
  await c.query(`INSERT INTO notifications(tenant_id, recipient_user_id, customer_id, booking_id, event_type, channel, message, status, sent_at)
                 VALUES ($1,$2,$3,$4,$5,$6,$7,'sent',now())`, [tenantId, userId, customerId, bookingId, event, channel, message]);
}
const page = (q) => ({ limit: Math.min(parseInt(q.limit || '50', 10) || 50, 200), offset: Math.max(parseInt(q.offset || '0', 10) || 0, 0) });
module.exports = { z, uuid, dateStr, timeStr, toDate, localDate, localMinutes, weekdayOf, hm, addMin, todayLocal, audit, notify, page, TZ_OFFSET };
