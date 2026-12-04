require('./env');
const path = require('path');
module.exports = async () => {
  const { migrate } = require('../src/db/migrate');
  const { seed } = require('../src/db/seed');
  await migrate({ reset: true });
  await seed({ file: path.join(__dirname, '..', '..', 'data', 'test-fixture.xlsx'), password: 'Password@123', extras: false });
};
