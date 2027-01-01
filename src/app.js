const path = require('node:path');
const express = require('express');
const {basicAuth, operationalAccess} = require('./api/access');
const {createFollowsRouter} = require('./api/follows');
const {SNAPSHOT_PATH} = require('./api/snapshot');
const {createWebuiRouter} = require('./api/webui');

function createApp({config, repository, orchestrator, checker, notify, logger, importLegacy, scraperTests}) {
  const app = express();
  app.disable('x-powered-by');
  app.all(SNAPSHOT_PATH, (req, res) => res.status(404).json({error: 'not_found'}));
  app.use('/api/follow', createFollowsRouter({apiToken: config.server.apiToken,
    maintenance: config.server.maintenance, repository, orchestrator, notify}));
  app.use(basicAuth(config.server));
  app.use('/webui/api/calendar', express.static(path.join(path.dirname(require.resolve('flatpickr/package.json')), 'dist')));
  app.get('/webui/api/scraper-tests.js', (req, res) => {
    res.sendFile(path.join(__dirname, '..', 'public', 'scraper-tests.js'));
  });
  app.use('/webui/api', operationalAccess(config.server.maintenance),
    createWebuiRouter({repository, orchestrator, checker, logger, importLegacy, scraperTests}));
  app.use(express.static(path.join(__dirname, '..', 'public')));
  app.use((error, req, res, next) => {
    logger.error('follow_http_error', {method: req.method, path: req.path,
      detail: error?.message || String(error)});
    res.status(500).json({error: 'internal_error'});
  });
  return app;
}

module.exports = {createApp};
