class FollowRepositoryError extends Error {
  constructor(code, message = code) {
    super(message);
    this.name = 'FollowRepositoryError';
    this.code = code;
  }
}

function normalizeUrl(value) {
  if (typeof value !== 'string' || value.length > 8192) {
    throw new FollowRepositoryError('invalid_url');
  }
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new FollowRepositoryError('invalid_url');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new FollowRepositoryError('invalid_url');
  }
  url.hash = '';
  return url.toString();
}

function normalizeUrls(values) {
  if (!Array.isArray(values)) throw new FollowRepositoryError('invalid_links');
  const seen = new Set();
  const urls = [];
  for (const value of values) {
    const url = normalizeUrl(value);
    if (seen.has(url)) continue;
    seen.add(url);
    urls.push(url);
  }
  if (urls.length === 0) throw new FollowRepositoryError('invalid_links');
  return urls;
}

function validateRegistrationId(value) {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) {
    throw new Error('Invalid Follow registration ID');
  }
}

function isWorkflowId(value) {
  return typeof value === 'string' && value !== '.' && value !== '..'
    && /^[A-Za-z0-9._:-]{1,128}$/.test(value);
}

function submittedLinks(links) {
  const urls = normalizeUrls(links);
  for (const value of urls) {
    const url = new URL(value);
    if (url.username || url.password) throw new Error('Invalid Follow link');
  }
  return urls;
}

function preparePackages(groups) {
  if (!Array.isArray(groups) || groups.length < 1 || groups.length > 2) throw new Error('Invalid Follow packages');
  const qualities = new Set();
  const names = new Set();
  const seenLinks = new Set();
  const packages = Array.from(groups, group => {
    const name = typeof group?.name === 'string' ? group.name.trim() : '';
    if (!group || !['1080p', '2160p'].includes(group.quality) || qualities.has(group.quality)
      || !name || names.has(name)) throw new Error('Invalid Follow package');
    qualities.add(group.quality);
    names.add(name);
    const links = submittedLinks(group.links);
    for (const link of links) {
      if (seenLinks.has(link)) throw new Error('Follow link assigned to multiple qualities');
      seenLinks.add(link);
    }
    return {name, quality: group.quality, links};
  });
  return {groups: packages, packages: packages.map(({name, links}) => ({name, links})), rarLinks: [...seenLinks]};
}

module.exports = {FollowRepositoryError, isWorkflowId, normalizeUrl, normalizeUrls, preparePackages, validateRegistrationId};
