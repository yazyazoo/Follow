const fs = require('node:fs');

function loadCredentials(credentialsFile) {
  try {
    const data = JSON.parse(fs.readFileSync(credentialsFile, 'utf8').replace(/^\uFEFF/, ''));
    if (data.schemaVersion === 1 && data.sites && !Array.isArray(data.sites) && typeof data.sites === 'object') {
      return data.sites;
    }
  } catch {
    // Invalid or unavailable operator configuration exposes no sites.
  }
  return {};
}

function siteAccount(sites, adapter, probe = false) {
  const entry = sites[adapter.siteId];
  if (!entry || entry.enabled !== true || (!probe && entry.status !== 'compatible')) return null;
  const {login} = entry;
  if (!login || typeof login.identifier !== 'string' || !login.identifier.trim()
    || typeof login.identifierType !== 'string' || !login.identifierType.trim()
    || typeof login.password !== 'string' || !login.password || !Array.isArray(entry.origins)) return null;
  const origins = adapter.origins.filter(origin => entry.origins.includes(origin));
  return origins.length ? {origins, login} : null;
}

module.exports = {loadCredentials, siteAccount};
