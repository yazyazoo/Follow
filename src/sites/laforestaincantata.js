const {siteAdapter, articleId, isArchiveUrl, readLinks} = require('./adapter');

async function selectArticle(page, {sourceVariantKey}) {
  const id = articleId(page.url());
  if (!id) return null;
  const body = page.locator('#full-story');
  const cards = body.locator('[data-film-version-card]');
  const prefix = 'foresta:' + id + ':';
  if (!await cards.count()) return !sourceVariantKey || sourceVariantKey === prefix + 'article' ? body : null;
  const keys = await cards.evaluateAll(nodes => {
    const counts = new Map();
    return nodes.map(node => {
      const label = node.querySelector('.film-version-card-read__badge,.film-version-card-read__title,.film-version-name,'
        + '.film-version-title,.film-version-card__title')?.textContent
        ?? node.querySelector('[data-report-panel] .film-version-report__title')?.textContent?.replace(/^Report\s*-\s*/i, '')
        ?? (node.innerText || node.textContent).trim().split('\n').find(line => line.trim());
      const slug = (label || 'versione').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
        .replace(/[^a-z0-9]+/g, ' ').trim().replace(/ /g, '-');
      const count = (counts.get(slug) || 0) + 1;
      counts.set(slug, count);
      return count === 1 ? slug : slug + '-' + count;
    });
  });
  const index = sourceVariantKey ? keys.findIndex(key => prefix + key === sourceVariantKey) : 0;
  return index < 0 ? null : cards.nth(index);
}

async function resolveLfiCrypt(root, origin) {
  function normalized(value) {
    try {
      const url = new URL(value);
      if (url.protocol !== 'https:' || !['lficrypt.org', 'www.lficrypt.org'].includes(url.hostname)
        || url.port || url.username || url.password || url.search
        || !/^\/[a-z0-9]{6,32}\.html$/i.test(url.pathname)) return null;
      return 'https://lficrypt.org' + url.pathname;
    } catch { return null; }
  }
  const candidates = [...root.querySelectorAll('a[href]')].map(anchor => anchor.href);
  candidates.push(...((root.innerText || '').match(/https:\/\/(?:www\.)?lficrypt\.org\/[a-z0-9]{6,32}\.html/gi) || []));
  const links = [];
  for (const collector of [...new Set(candidates.map(normalized).filter(Boolean))]) {
    const endpoint = new URL('/engine/ajax/lficrypt_links.php', origin);
    endpoint.searchParams.set('url', collector);
    const response = await fetch(endpoint.href, {credentials: 'same-origin'});
    if (!response.ok) throw new Error('LFiCrypt non disponibile.');
    const payload = await response.json();
    if (!payload || payload.ok !== true || !Array.isArray(payload.links)) {
      throw new Error('Risposta LFiCrypt non valida.');
    }
    links.push(...payload.links);
  }
  return links;
}

const adapter = siteAdapter({siteId: 'laforestaincantata', origins: ['https://laforestaincantata.me'],
  bodySelector: '#full-story', selectArticle});

adapter.readLinks = async (page, root) => {
  const direct = await readLinks(root, adapter.lockSelector);
  if (direct.length) return direct;
  const resolved = await root.evaluate(resolveLfiCrypt, new URL(page.url()).origin);
  return [...new Set(resolved.filter(value => {
    try { return isArchiveUrl(new URL(value)); } catch { return false; }
  }))];
};

module.exports = adapter;
