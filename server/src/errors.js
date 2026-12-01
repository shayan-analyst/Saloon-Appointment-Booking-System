class HttpError extends Error {
  constructor(status, message, extra = {}) { super(message); this.status = status; this.extra = extra; }
}
const bad = (m, x) => new HttpError(400, m, x);
const forbidden = (m = 'You are not allowed to do this.') => new HttpError(403, m);
const notFound = (m = 'Not found.') => new HttpError(404, m);
const conflict = (m, x) => new HttpError(409, m, x);
module.exports = { HttpError, bad, forbidden, notFound, conflict };
