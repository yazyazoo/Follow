const {createHash, timingSafeEqual} = require('node:crypto');

function sameSecret(actual, expected) {
  if (typeof actual !== 'string' || typeof expected !== 'string' || !actual || !expected) return false;
  return timingSafeEqual(createHash('sha256').update(actual).digest(),
    createHash('sha256').update(expected).digest());
}

function basicCredentials(header) {
  const encoded = /^Basic\s+(.+)$/.exec(header || '')?.[1];
  if (!encoded) return null;
  let decoded;
  try { decoded = Buffer.from(encoded, 'base64').toString('utf8'); } catch { return null; }
  const separator = decoded.indexOf(':');
  return separator < 0 ? null : [decoded.slice(0, separator), decoded.slice(separator + 1)];
}

function basicAuth({webUsername, webPassword}) {
  return (req, res, next) => {
    const credentials = basicCredentials(req.get('authorization'));
    if (!credentials || !sameSecret(credentials[0], webUsername) || !sameSecret(credentials[1], webPassword)) {
      res.set('WWW-Authenticate', 'Basic realm="Follow"');
      return res.status(401).send('Authentication required');
    }
    return next();
  };
}

function operationalAccess(maintenance) {
  return (req, res, next) => {
    if (maintenance && !['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      return res.status(503).json({error: 'follow_maintenance'});
    }
    return next();
  };
}

module.exports = {sameSecret, basicAuth, operationalAccess};
