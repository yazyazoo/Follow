const path = require('node:path');
const express = require('express');
const {createFollowsRouter, sameSecret} = require('./api/follows');
const {createWebuiRouter} = require('./api/webui');

function basicCredentials(header) {
  const encoded = /^Basic\s+(.+)$/.exec(header || '')?.[1];
  if (!encoded) return null;
  let decoded;
  try { decoded = Buffer.from(encoded, 'base64').toString('utf8'); } catch { return null; }
  const separator = decoded.indexOf(':');
  return separator < 0 ? null : [decoded.slice(0, separator), decoded.slice(separator + 1)];
}

function createApp({config, repository, orchestrator, notify, logger, importLegacy}) {
  const app = express();
  app.disable('x-powered-by');
  app.use('/api/follow', createFollowsRouter({apiToken: config.server.apiToken,
    repository, orchestrator, notify}));
  app.use((req, res, next) => {
    const credentials = basicCredentials(req.get('authorization'));
    if (!credentials || !sameSecret(credentials[0], config.server.webUsername)
      || !sameSecret(credentials[1], config.server.webPassword)) {
      res.set('WWW-Authenticate', 'Basic realm="Follow"');
      return res.status(401).send('Authentication required');
    }
    next();
  });
  app.use('/webui/api', createWebuiRouter({repository, orchestrator, logger, importLegacy}));
  app.use(express.static(path.join(__dirname, '..', 'public')));
  app.use((error, req, res, next) => {
    logger.error('follow_http_error', {method: req.method, path: req.path,
      detail: error?.message || String(error)});
    res.status(500).json({error: 'internal_error'});
  });
  return app;
}

module.exports = {createApp};
