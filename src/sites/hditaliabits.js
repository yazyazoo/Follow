const {siteAdapter, articleId} = require('./adapter');

async function selectArticle(page, {sourceVariantKey}) {
  const body = page.locator('.short-item .full-text');
  const id = articleId(page.url());
  if (!id) return null;
  const prefix = 'hditaliabits:' + id;
  const picker = body.locator('.dl-picker');
  if (!await picker.count()) return !sourceVariantKey || sourceVariantKey === prefix ? body : null;
  if (await picker.getAttribute('data-dl-page') !== id) return null;
  const panels = picker.locator('.dl-picker__detail[data-dl-quality]');
  const suffixes = await panels.evaluateAll(nodes => nodes.map(node => {
    const season = node.closest('.dl-picker__season[data-dl-season]')?.getAttribute('data-dl-season');
    return (season == null ? '' : 's' + Number(season) + ':') + node.getAttribute('data-dl-quality').trim();
  }));
  const keys = suffixes.map(suffix => prefix + ':' + suffix);
  const index = sourceVariantKey ? keys.indexOf(sourceVariantKey) : 0;
  return !keys.length || index < 0 || new Set(keys).size !== keys.length ? null : panels.nth(index);
}

module.exports = siteAdapter({siteId: 'hditaliabits', origins: ['https://hditaliabits.online'],
  bodySelector: '.short-item .full-text',
  lockSelector: '#thx [onclick*="tanksForNews"], .dl-picker__locked [data-dl-action="thanks"]', selectArticle});
