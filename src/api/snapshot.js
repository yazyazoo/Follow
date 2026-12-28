const express = require('express');
const {basicAuth} = require('./access');
const {SnapshotError} = require('../snapshot');

const SNAPSHOT_PATH = '/operator/api/follow/snapshot';
const SNAPSHOT_MAX_BYTES = 16 * 1024 * 1024;

function createOperatorApp({server, history, logger}) {
  const app = express();
  app.disable('x-powered-by');
  app.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  app.use(basicAuth(server));

  app.get(SNAPSHOT_PATH, async (req, res) => {
    const body = await history.exportSnapshot();
    if (Buffer.byteLength(body) > SNAPSHOT_MAX_BYTES) {
      return res.status(413).json({error: 'payload_too_large'});
    }
    return res.type('json').send(body);
  });
  app.post(SNAPSHOT_PATH, (req, res, next) => {
    if (req.get('x-requested-with') !== 'XMLHttpRequest') {
      return res.status(403).json({error: 'follow_request_forbidden'});
    }
    if (!server.maintenance) return res.status(409).json({error: 'follow_maintenance_required'});
    if (!req.is('application/json')) return res.status(415).json({error: 'unsupported_media_type'});
    return next();
  }, express.text({type: 'application/json', limit: SNAPSHOT_MAX_BYTES}), async (req, res) => {
    const result = await history.importSnapshot(req.body);
    res.status(201).json(result);
  });

  app.use((error, req, res, next) => {
    if (error?.type === 'entity.too.large') return res.status(413).json({error: 'payload_too_large'});
    if (error?.status === 400) return res.status(400).json({error: 'invalid_follow_snapshot'});
    if (error?.status === 415) return res.status(415).json({error: 'unsupported_media_type'});
    if (error instanceof SnapshotError) {
      const status = error.code === 'follow_snapshot_target_not_empty' ? 409 : 400;
      return res.status(status).json({error: error.code});
    }
    if (/^(22|23)[0-9A-Z]{3}$/.test(error?.code || '')) {
      return res.status(400).json({error: 'invalid_follow_snapshot'});
    }
    logger.error('follow_snapshot_http_error', {method: req.method, code: error?.code || error?.name});
    return res.status(500).json({error: 'internal_error'});
  });
  return app;
}

module.exports = {SNAPSHOT_PATH, createOperatorApp};
