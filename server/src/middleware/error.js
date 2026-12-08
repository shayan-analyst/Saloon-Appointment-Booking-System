const { ZodError } = require('zod');
const { HttpError } = require('../errors');
module.exports = (err, req, res, _next) => {
  if (err instanceof ZodError) {
    return res.status(400).json({ error: 'Some fields are not valid.', details: err.issues.map((i) => ({ field: i.path.join('.'), message: i.message })) });
  }
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message, ...err.extra });
  if (err && err.code === '23P01') return res.status(409).json({ error: 'That time is no longer free for this professional.', code: 'SLOT_TAKEN' });
  if (err && err.code === '23505') return res.status(409).json({ error: 'A record with these details already exists.' });
  if (err && (err.code === '23503' || err.code === '23514' || err.code === '22P02')) return res.status(400).json({ error: 'Some of the values are not valid.' });
  if (err && err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Request body is not valid JSON.' });
  console.error(err);
  res.status(500).json({ error: 'Something went wrong on our side. Please try again.' });
};
