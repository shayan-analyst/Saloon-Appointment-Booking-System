const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const rateLimit = require('express-rate-limit');
const errorHandler = require('./middleware/error');
const cfg = require('./config');

function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(helmet());
  app.use(cors({ origin: process.env.CORS_ORIGIN ? process.env.CORS_ORIGIN.split(',') : true, allowedHeaders: ['Content-Type', 'Authorization', 'X-Tenant'] }));
  app.use(express.json({ limit: '100kb' }));
  app.get('/api/health', (_req, res) => res.json({ status: 'ok', env: cfg.env, service: 'groomslots-api' }));
  if (cfg.env !== 'test') app.use('/api/auth/login', rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: true, legacyHeaders: false }));
  app.use('/api/auth', require('./modules/auth'));
  app.use('/api/public', require('./modules/public'));
  app.use('/api/admin', require('./modules/admin'));
  app.use('/api/bookings', require('./modules/bookings'));
  app.use('/api', require('./modules/org'));
  app.use('/api', require('./modules/people'));
  app.use('/api', require('./modules/customers'));
  app.use('/api', require('./modules/ops'));
  app.use('/api', (_req, res) => res.status(404).json({ error: 'Unknown endpoint.' }));
  app.use(errorHandler);
  return app;
}
module.exports = createApp();
module.exports.createApp = createApp;
