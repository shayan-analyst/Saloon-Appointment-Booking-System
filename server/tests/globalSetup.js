require('./env');
module.exports = async () => {
  const { migrate } = require('../src/db/migrate');
  const { seed } = require('../src/db/seed');
  await migrate({ reset: true });
  await seed();
};
