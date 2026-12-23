// Every test Eyeball has, in one run:   EYEBALL_MEMORY=1 node test/run.js   (or `npm test`)
//
//   core.test.js    the game's rules: days, the five charts, scores, streaks
//   server.test.js  the server over HTTP: alerts, the daily tick, crews
//   page.test.js    the page's promises: no inline script, the look, the files
//
// Nothing here touches the network: the store is the memory one and alerts
// go to a stand-in push service.

if (process.env.EYEBALL_MEMORY !== '1') {
  console.error('run with EYEBALL_MEMORY=1');
  process.exit(1);
}

const h = require('./harness');
const { app } = require('../server');

require('./core.test');
require('./server.test');
require('./page.test');

h.run(app);
