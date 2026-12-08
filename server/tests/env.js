process.env.NODE_ENV = 'test';
const admin = process.env.TEST_ADMIN_DATABASE_URL || 'postgres://postgres:postgres@localhost:5432/groomslots_test';
process.env.ADMIN_DATABASE_URL = admin;
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || admin.replace(/\/\/[^@]*@/, '//groomslot_app:groomslot_app@');
