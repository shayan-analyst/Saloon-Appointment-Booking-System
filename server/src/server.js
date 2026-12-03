// Local / Render / Docker: start listening. On Vercel the exported app is used as the function handler.
const app = require('./app');
const cfg = require('./config');
if (require.main === module) app.listen(cfg.port, () => console.log(`GroomSlot API listening on :${cfg.port} (${cfg.env})`));
module.exports = app;
