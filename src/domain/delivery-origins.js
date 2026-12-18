const collectorOrigins = new Map([
  ['lficrypt', new Set(['https://lficrypt.org', 'https://www.lficrypt.org'])],
  ['controlc', new Set(['https://controlc.com'])]
]);

function httpsOrigin(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.origin : null;
  } catch {
    return null;
  }
}

function navigationOrigins(deliveryType, sourceOrigins) {
  const allowed = new Set(sourceOrigins);
  if (deliveryType === undefined) {
    for (const origins of collectorOrigins.values()) for (const origin of origins) allowed.add(origin);
  } else {
    for (const origin of collectorOrigins.get(deliveryType) || []) allowed.add(origin);
  }
  return allowed;
}

function isAllowedUrl(value, origins) {
  const origin = httpsOrigin(value);
  return origin !== null && origins.has(origin);
}

function isCollectorUrl(value, deliveryType) {
  return isAllowedUrl(value, collectorOrigins.get(deliveryType) || new Set());
}

module.exports = {isAllowedUrl, isCollectorUrl, navigationOrigins};
