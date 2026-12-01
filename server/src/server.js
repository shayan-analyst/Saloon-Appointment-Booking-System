const { createApp } = require('./app');
const cfg = require('./config');
createApp().listen(cfg.port, () => console.log(`GroomSlot API listening on :${cfg.port} (${cfg.env})`));
