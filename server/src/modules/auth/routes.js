const router = require('express').Router();
const bcrypt = require('bcryptjs');
const { z } = require('zod');
const rateLimit = require('express-rate-limit');
const cfg = require('../../config');
const { withTenant, withPlatform } = require('../../db/pool');
const { sign, requireAuth } = require('../../middleware/auth');
const { requireTenant } = require('../../middleware/tenant');
const { HttpError, conflict } = require('../../errors');

const limiter = rateLimit({ windowMs: 60_000, limit: cfg.env === 'test' ? 1000 : 20, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many attempts. Please wait a minute.' } });
const phone = z.string().trim().min(7).max(20);
const password = z.string().min(8, 'Use at least 8 characters.').max(72);
const publicUser = (u) => ({ id: u.user_id, name: u.name, email: u.email, phone: u.phone, role: u.role, tenantId: u.tenant_id });

// FR-AUTH-01: customer self-registration
router.post('/register', limiter, requireTenant, async (req, res, next) => {
  try {
    const b = z.object({ name: z.string().trim().min(2).max(100), phone, email: z.string().trim().email().max(120), password }).parse(req.body);
    const hash = await bcrypt.hash(b.password, cfg.bcryptRounds);
    const user = await withTenant(req.tenant.id, async (c) => {
      const dup = await c.query('SELECT 1 FROM users WHERE lower(email)=lower($1) OR phone=$2', [b.email, b.phone]);
      if (dup.rowCount) throw conflict('An account with this email or phone already exists.');
      return (await c.query("INSERT INTO users(tenant_id, role, name, email, phone, password_hash) VALUES ($1,'Customer',$2,$3,$4,$5) RETURNING *", [req.tenant.id, b.name, b.email, b.phone, hash])).rows[0];
    });
    res.status(201).json({ token: sign(user), user: publicUser(user) });
  } catch (e) { next(e); }
});

async function attemptLogin(findUser, password_, ctxRunner) {
  return ctxRunner(async (c) => {
    const u = (await findUser(c)).rows[0];
    const generic = new HttpError(401, 'Email/phone or password is not correct.');
    if (!u || !u.password_hash) throw generic;
    if (u.status !== 'Active') throw new HttpError(403, 'This account is inactive. Please contact the salon.');
    if (u.locked_until && new Date(u.locked_until) > new Date()) throw new HttpError(423, 'Too many wrong attempts. Try again in a few minutes.');
    const ok = await bcrypt.compare(password_, u.password_hash);
    if (!ok) {
      const attempts = u.failed_attempts + 1;
      const lock = attempts >= cfg.maxFailedLogins;
      await c.query("UPDATE users SET failed_attempts=$2, locked_until = CASE WHEN $3 THEN now() + ($4 || ' minutes')::interval ELSE NULL END WHERE user_id=$1", [u.user_id, lock ? 0 : attempts, lock, String(cfg.lockMinutes)]);
      // commit the counter even though we reject the request
      return { fail: lock ? new HttpError(423, 'Too many wrong attempts. Try again in a few minutes.') : generic };
    }
    await c.query('UPDATE users SET failed_attempts=0, locked_until=NULL WHERE user_id=$1', [u.user_id]);
    return { user: u };
  });
}

// FR-AUTH-02 / FR-AUTH-06: login by email or phone; lock after five failures
router.post('/login', limiter, requireTenant, async (req, res, next) => {
  try {
    const b = z.object({ identifier: z.string().trim().min(3).max(120), password: z.string().min(1).max(72) }).parse(req.body);
    const out = await attemptLogin((c) => c.query('SELECT * FROM users WHERE lower(email)=lower($1) OR phone=$1', [b.identifier]), b.password, (fn) => withTenant(req.tenant.id, fn));
    if (out.fail) throw out.fail;
    res.json({ token: sign(out.user), user: publicUser(out.user) });
  } catch (e) { next(e); }
});

router.post('/admin/login', limiter, async (req, res, next) => {
  try {
    const b = z.object({ identifier: z.string().trim().min(3).max(120), password: z.string().min(1).max(72) }).parse(req.body);
    const out = await attemptLogin((c) => c.query("SELECT * FROM users WHERE role='Admin' AND lower(email)=lower($1)", [b.identifier]), b.password, (fn) => withPlatform(fn));
    if (out.fail) throw out.fail;
    res.json({ token: sign(out.user), user: publicUser(out.user) });
  } catch (e) { next(e); }
});

router.get('/me', requireAuth, async (req, res, next) => {
  try {
    const u = (await req.db((c) => c.query('SELECT * FROM users WHERE user_id=$1', [req.user.id]))).rows[0];
    res.json({ user: publicUser(u) });
  } catch (e) { next(e); }
});
module.exports = router;
