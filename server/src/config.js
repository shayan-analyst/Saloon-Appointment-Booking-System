require('dotenv').config({ quiet: true });
const env = process.env.NODE_ENV || 'development';
if (env === 'production' && !process.env.JWT_SECRET) throw new Error('JWT_SECRET must be set in production');
module.exports = {
  env,
  port: parseInt(process.env.PORT || '4000', 10),
  // Application connection: restricted role, row-level security always applies
  databaseUrl: process.env.DATABASE_URL || 'postgres://groomslot_app:groomslot_app@localhost:5432/groomslots_dev',
  // Admin connection: used only by migrate/seed scripts
  adminDatabaseUrl: process.env.ADMIN_DATABASE_URL || 'postgres://postgres:postgres@localhost:5432/groomslots_dev',
  jwtSecret: process.env.JWT_SECRET || 'dev-only-secret-change-me',
  jwtExpires: process.env.JWT_EXPIRES || '8h',
  bcryptRounds: env === 'test' ? 4 : 12,
  maxFailedLogins: 5,
  lockMinutes: 15,
  platformDomain: process.env.PLATFORM_DOMAIN || 'groomslot.com',
};
