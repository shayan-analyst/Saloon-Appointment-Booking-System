// In-app and email notifications (FR-NTF-01..05). Barber messages never contain prices.
const nodemailer = require('nodemailer');
const cfg = require('../../config');
const { withTenant } = require('../../db/pool');

const transport = nodemailer.createTransport(process.env.SMTP_URL || { jsonTransport: true });

async function notify(c, tenantId, userId, type, message, { email = false } = {}) {
  await c.query("INSERT INTO notifications(tenant_id,user_id,channel,type,message,status) VALUES ($1,$2,'in_app',$3,$4,'Sent')", [tenantId, userId, type, message]);
  if (email) await c.query("INSERT INTO notifications(tenant_id,user_id,channel,type,message,status) VALUES ($1,$2,'email',$3,$4,'Queued')", [tenantId, userId, type, message]);
}
async function staffIds(c, roles = ['Receptionist', 'Owner']) {
  return (await c.query("SELECT user_id FROM users WHERE role = ANY($1::text[]) AND status='Active'", [roles])).rows.map((r) => r.user_id);
}
// Sends queued emails after the booking transaction has committed. Failures never break the booking.
async function flushEmails(tenantId) {
  try {
    const rows = await withTenant(tenantId, (c) => c.query("SELECT n.notification_id, n.type, n.message, u.email, u.name FROM notifications n JOIN users u ON u.user_id=n.user_id WHERE n.channel='email' AND n.status='Queued' ORDER BY 1 LIMIT 50")).then((r) => r.rows);
    for (const n of rows) {
      let status = 'Sent';
      try { await transport.sendMail({ from: process.env.MAIL_FROM || 'GroomSlot <no-reply@groomslot.test>', to: n.email, subject: 'GroomSlot: ' + n.type.replace(/_/g, ' '), text: n.message }); } catch { status = 'Failed'; }
      await withTenant(tenantId, (c) => c.query('UPDATE notifications SET status=$2 WHERE notification_id=$1', [n.notification_id, status]));
    }
  } catch (e) { if (cfg.env !== 'test') console.error('email flush failed', e.message); }
}
module.exports = { notify, staffIds, flushEmails };
