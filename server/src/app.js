const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const { resolveTenant } = require('./middleware/tenant');
const errorHandler = require('./middleware/error');
const cfg = require('./config');

function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1); // behind the Vercel/Render proxy: real client IP for rate limiting
  app.use(helmet());
  app.use(cors({ origin: process.env.CORS_ORIGIN ? process.env.CORS_ORIGIN.split(',') : true, allowedHeaders: ['Content-Type', 'Authorization', 'X-Tenant'] }));
  app.use(express.json({ limit: '100kb' }));
  app.get('/api/health', (_req, res) => res.json({ status: 'ok', env: cfg.env }));

  app.use(resolveTenant);
  const tenants = require('./modules/tenants/routes');
  const services = require('./modules/services/routes');
  app.use('/api/auth', require('./modules/auth/routes'));
  app.use('/api/salons', tenants.pub);
  app.use('/api/admin', tenants.admin);
  app.use('/api/public', services.publicRouter);
  app.use('/api/settings', require('./modules/settings/routes'));
  app.use('/api/services', services.router);
  app.use('/api/staff', require('./modules/staff/routes'));
  app.use('/api/branches', require('./modules/branches/routes'));
  app.use('/api/memberships', require('./modules/memberships/routes'));
  app.use('/api/offers', require('./modules/offers/routes'));
  app.use('/api/customers', require('./modules/customers/routes'));
  app.use('/api/feedback', require('./modules/feedback/routes'));
  const bookings = require('./modules/bookings/routes');
  app.use('/api/bookings', bookings.router);
  app.use('/api/availability', (req, res, next) => { req.url = '/availability' + (req.url === '/' ? '' : req.url); bookings.router(req, res, next); });
  app.use('/api/notifications', bookings.notifRouter);
  app.use('/api', (_req, res) => res.status(404).json({ error: 'Unknown endpoint.' }));
  app.use(errorHandler);
  return app;
}
// Hosting platforms (Vercel) load this file and expect the Express app itself as the export.
// The factory stays available for tests: require('./app').createApp()
module.exports = createApp();
module.exports.createApp = createApp;
