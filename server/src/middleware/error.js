const { ZodError } = require('zod');
const { HttpError } = require('../errors');

// Turn zod issues into short messages a person can act on: "Phone must be at least 7 characters."
const LABEL = { full_name: 'Full name', email: 'Email', phone: 'Phone', password: 'Password', name: 'Name', slug: 'Address (slug)', duration_min: 'Duration', price_pkr: 'Price', monthly_price_pkr: 'Monthly price', start: 'Start time', date: 'Date' };
const label = (path) => { const k = String(path[path.length - 1] ?? 'value'); return LABEL[k] || (k.charAt(0).toUpperCase() + k.slice(1).replace(/_/g, ' ')); };
function say(i) {
  const l = label(i.path);
  if (i.code === 'invalid_type') return `${l} is required.`;
  if (i.code === 'invalid_format' && i.format === 'email') return `${l} must be a valid email address.`;
  if (i.code === 'invalid_format' && i.format === 'uuid') return `${l} is not valid.`;
  if (i.code === 'invalid_format') return `${l} has an invalid format.`;
  if (i.code === 'too_small' && i.origin === 'string') return Number(i.minimum) <= 1 ? `${l} is required.` : `${l} must be at least ${i.minimum} characters.`;
  if (i.code === 'too_big' && i.origin === 'string') return `${l} must be at most ${i.maximum} characters.`;
  if (i.code === 'too_small') return `${l} must be at least ${i.minimum}.`;
  if (i.code === 'too_big') return `${l} must be at most ${i.maximum}.`;
  if (i.code === 'invalid_value') return `${l} has an unsupported value.`;
  return i.message && !/^Too |^Invalid input/.test(i.message) ? `${l}: ${i.message}` : `${l} is not valid.`;
}
module.exports = (err, req, res, _next) => {
  if (err instanceof ZodError) {
    const details = err.issues.map((i) => ({ field: i.path.join('.'), message: say(i) }));
    return res.status(400).json({ error: details.slice(0, 3).map((d) => d.message).join(' '), details });
  }
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message, ...err.extra });
  if (err && err.code === '23P01') return res.status(409).json({ error: 'That time is no longer free for this professional.', code: 'SLOT_TAKEN' });
  if (err && err.code === '23505') return res.status(409).json({ error: 'A record with these details already exists.' });
  if (err && (err.code === '23503' || err.code === '23514' || err.code === '22P02')) return res.status(400).json({ error: 'Some of the values are not valid.' });
  if (err && err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Request body is not valid JSON.' });
  console.error(err);
  res.status(500).json({ error: 'Something went wrong on our side. Please try again.' });
};
