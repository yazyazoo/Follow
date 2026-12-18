const {siteAdapter} = require('./adapter');

function titanLoggedIn() {
  return location.pathname === '/' && !document.querySelector('a[href="/accedi"], a[href^="/accedi?"], a[href*="titanhd.space/accedi"]');
}

async function submitTitanThanks({mediaId, releaseKey}) {
  const response = await fetch('/api/media/thanks', {
    method: 'POST', credentials: 'same-origin', redirect: 'error', cache: 'no-store',
    headers: {'content-type': 'application/json'},
    body: JSON.stringify({mediaId, releaseKey})
  });
  return response.status;
}

async function sendThanks(page, selection, root) {
  const mediaId = await page.locator('.rel-picker[data-media-id]').getAttribute('data-media-id');
  const button = root.locator('button[data-thanks][data-release-key]');
  if (!mediaId || await button.count() !== 1) return false;
  const releaseKey = await button.getAttribute('data-release-key');
  if (!releaseKey) return false;
  const status = await page.evaluate(submitTitanThanks, {mediaId, releaseKey});
  return status >= 200 && status < 300;
}

async function selectArticle(page, {sourceVariantKey}) {
  const releases = page.locator('[data-rel-panel]');
  const panels = await releases.count()
    ? page.locator('[data-rel-panel] [data-season-panel], [data-rel-panel]:not(:has([data-season-panel]))')
    : page.locator('[data-hl]');
  const keys = await panels.evaluateAll(nodes => nodes.map((panel, index) => {
    const linkNode = panel.matches('[data-hl]') ? panel : panel.querySelector('[data-hl]');
    const release = panel.getAttribute('data-version-key') ?? linkNode?.getAttribute('data-hl-key') ?? 'release';
    return release + ':' + index;
  }));
  const index = sourceVariantKey ? keys.indexOf(sourceVariantKey) : 0;
  return index < 0 || !keys.length ? null : panels.nth(index);
}

module.exports = siteAdapter({siteId: 'titanhd', origins: ['https://titanhd.space'],
  bodySelector: '[data-rel-panel], [data-hl]', lockSelector: '[data-locked="1"]', loginPath: '/accedi',
  loggedInCheck: titanLoggedIn, selectArticle, sendThanks});
