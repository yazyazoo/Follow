const {ReaderFailure, isTemporaryBrowserError, checkResponse} = require('../browser/session-manager');

function hasChallenge(landing = false) {
  const visible = el => el.getClientRects().length > 0;
  if (landing && [...document.querySelectorAll('input[type="password"]')].some(visible)) return true;
  const widgets = document.querySelectorAll('iframe[src*="captcha" i], iframe[src*="challenges.cloudflare.com"], '
    + '.g-recaptcha, .h-captcha, .cf-turnstile, [name="captcha"], #challenge-running, #challenge-form');
  return [...widgets].some(visible) || /just a moment|attention required|verifica di essere umano|verify (?:that )?you are human|checking your browser/i
    .test(document.title + '\n' + (document.body?.innerText || '').slice(0, 2500));
}

function loggedIn() {
  return Boolean(document.querySelector('a[href*="logout" i], form[action*="logout" i], [data-action="logout"]'));
}

function loginDenied() {
  const denial = /^(?:(?:401|403)\s*[-:]?\s*)?(?:forbidden|unauthorized|access denied|invalid credentials|invalid username or password|accesso negato|credenziali (?:errate|non valide))(?:[.!:]|$)/i;
  const messages = [document.title, document.body?.innerText, ...Array.from(
    document.querySelectorAll('h1, h2, [role="alert"], .error-message'), element => element.innerText)];
  return messages.some(text => denial.test((text || '').trim().split('\n')[0]));
}

function submitLogin({origin, identifier, password}) {
  if (location.origin !== origin) return false;
  const candidates = [...document.forms].filter(form => {
    const target = new URL(form.action, location.href);
    return target.origin === origin && form.method.toLowerCase() === 'post'
      && form.querySelector('input[type="password"]') && !form.querySelector('input[autocomplete="new-password"]');
  });
  if (candidates.length !== 1) return false;
  const form = candidates[0];
  const identifierField = form.querySelector('input[name="login_name"],input[autocomplete="username"],'
    + 'input[type="email"],input[name="username"],input[name="identifier"],input[name="email"],input[name="log"],input[type="text"]');
  const passwordField = form.querySelector('input[type="password"]');
  const button = form.querySelector('button[type="submit"],input[type="submit"],button:not([type])');
  if (!identifierField || !button || (button.formAction && button.hasAttribute('formaction')
    && new URL(button.formAction).origin !== origin) || (button.hasAttribute('formmethod') && button.formMethod !== 'post')) return false;
  for (const [field, value] of [[identifierField, identifier], [passwordField, password]]) {
    field.value = value;
    field.dispatchEvent(new Event('input', {bubbles: true}));
    field.dispatchEvent(new Event('change', {bubbles: true}));
  }
  const action = new URL(button.hasAttribute('formaction') ? button.formAction : form.action);
  action.hash = '';
  form.requestSubmit(button);
  return action.href;
}

async function carriesSubmittedLogin(request, {identifier, password}) {
  try {
    const type = request.headers()['content-type'] || '';
    const mime = type.split(';', 1)[0].trim().toLowerCase();
    const json = mime === 'application/json' || (mime.startsWith('application/') && mime.endsWith('+json'));
    if (!json && mime !== 'application/x-www-form-urlencoded' && mime !== 'multipart/form-data') return false;
    const body = request.postDataBuffer();
    if (!body || body.length > 64 * 1024) return false;
    const payload = new Response(body, {headers: {'content-type': type}});
    const values = json ? [await payload.json()] : [...(await payload.formData()).values()].filter(v => typeof v === 'string');
    let foundIdentifier = false;
    let foundPassword = false;
    while (values.length) {
      const value = values.pop();
      if (value && typeof value === 'object') values.push(...Object.values(value));
      else if (!foundIdentifier && value === identifier) foundIdentifier = true;
      else if (value === password) foundPassword = true;
      if (foundIdentifier && foundPassword) return true;
    }
  } catch { /* An opaque payload supplies no evidence that this POST was the login. */ }
  return false;
}

async function login(page, account, origin, freshLogin, loginPath = '/', loggedInCheck = loggedIn, timeoutMs) {
  const startedAt = performance.now();
  const response = await page.goto(new URL(loginPath, origin + '/').href, {waitUntil: 'domcontentloaded', timeout: timeoutMs});
  if (!account.origins.includes(new URL(page.url()).origin)
    || await page.evaluate(hasChallenge)) throw new ReaderFailure('login_required');
  checkResponse(response, 'login_required');
  if (await page.evaluate(loggedInCheck)) {
    if (freshLogin) throw new ReaderFailure('login_required');
    return;
  }
  const currentOrigin = new URL(page.url()).origin;
  // Observe before requesting submission: even a fast POST can reply before evaluate returns.
  let documentFailure;
  const failedPosts = new Map();
  const requestsDuringSubmit = new WeakSet();
  const observeRequest = request => requestsDuringSubmit.add(request);
  const alternateResponses = [];
  function observe(response) {
    const status = response.status();
    if (status !== 401 && status !== 403 && status !== 429 && (status < 500 || status > 599)) return;
    const request = response.request();
    if (!requestsDuringSubmit.has(request) || !account.origins.includes(new URL(response.url()).origin) || request.serviceWorker?.()) return;
    try { if (request.frame() !== page.mainFrame()) return; } catch { return; }
    if (request.isNavigationRequest()) documentFailure = status;
    if (request.method() === 'POST') failedPosts.set(request.url(), status);
    if (request.method() === 'POST' && ['xhr', 'fetch'].includes(request.resourceType()) &&
      new URL(request.url()).origin === currentOrigin) {
      // Only a boolean leaves the body check. A telemetry POST during submit can also be denied.
      alternateResponses.push(carriesSubmittedLogin(request, account.login).then(matches => matches ? status : null));
    }
  }
  page.on('request', observeRequest);
  page.on('response', observe);
  try {
    const action = await page.evaluate(submitLogin, {
      origin: currentOrigin, identifier: account.login.identifier, password: account.login.password
    });
    if (!action) throw new ReaderFailure('login_required');
    let waitError;
    const remaining = timeoutMs === undefined ? undefined : Math.max(1, Math.floor(timeoutMs - (performance.now() - startedAt)));
    try { await page.waitForFunction(loggedInCheck, undefined, {timeout: remaining}); } catch (error) { waitError = error; }
    const statuses = [documentFailure, failedPosts.get(action), ...await Promise.all(alternateResponses)];
    if (statuses.some(status => status === 401 || status === 403)) throw new ReaderFailure('login_rejected');
    if (!account.origins.includes(new URL(page.url()).origin) || await page.evaluate(hasChallenge)) {
      throw new ReaderFailure('login_required');
    }
    const temporaryStatus = statuses.find(status => status === 429 || status >= 500);
    if (temporaryStatus) throw new ReaderFailure('landing_temporarily_unavailable', {httpStatus: temporaryStatus});
    if (waitError) {
      if (await page.evaluate(loginDenied)) throw new ReaderFailure('login_rejected');
      if (isTemporaryBrowserError(waitError) && !await page.evaluate(hasChallenge, true)) {
        throw new ReaderFailure('landing_temporarily_unavailable', {cause: waitError});
      }
      throw new ReaderFailure('login_required');
    }
  } finally {
    page.off('request', observeRequest);
    page.off('response', observe);
  }
}

function linkCandidates(root, lockSelector) {
  const visibleText = root.innerText || '';
  const fullText = root.textContent || '';
  const text = visibleText + '\n' + fullText;
  if (lockSelector && (root.matches(lockSelector) || root.querySelector(lockSelector)
    || /(?:testo nascosto.{0,80}ringrazi|per vedere i links.{0,80}ringrazi|necessario ringraziare)/is.test(text))) return [];
  const links = new Set();
  function add(value) {
    try {
      const url = new URL(value);
      if (!/^https?:$/.test(url.protocol) || url.username || url.password) return;
      links.add(url.href);
    } catch { /* Non-URL text. */ }
  }
  const texts = [visibleText];
  const walker = root.ownerDocument?.createTreeWalker(root, 4);
  if (walker) {
    while (walker.nextNode()) texts.push(walker.currentNode.nodeValue || '');
  } else {
    texts.push(fullText);
  }
  for (const el of root.querySelectorAll('a[href],textarea,[data-hl-links],[data-jd-link],input[name="urls"],#campo-aggiuntivo')) {
    if (el.matches('a[href]')) add(el.href);
    else texts.push(el.getAttribute('data-hl-links') || el.getAttribute('data-jd-link') || el.value || el.textContent || '');
  }
  for (const text of texts) {
    for (const url of text.match(/https?:\/\/[^\s<>"'[\]]+/gi) || []) add(url.replace(/[),.;]+$/, ''));
  }
  return [...links];
}

function articleId(url) {
  const parsed = new URL(url);
  return parsed.searchParams.get('newsid') || parsed.pathname.match(/\/(\d+)-[^/]+\.html$/i)?.[1];
}

function collectorUrl(values, type) {
  for (const value of values) {
    try {
      const url = new URL(value);
      if (url.protocol !== 'https:' || url.username || url.password || url.port) continue;
      if (type === 'lficrypt' && ['lficrypt.org', 'www.lficrypt.org'].includes(url.hostname)
        && /^\/[a-z0-9]{6,32}\.html$/i.test(url.pathname) && !url.search) {
        return 'https://lficrypt.org' + url.pathname;
      }
      if (type === 'controlc' && url.hostname === 'controlc.com' && /^\/[a-z0-9]+\/?$/i.test(url.pathname)) {
        url.hash = '';
        return url.href;
      }
    } catch { /* Ignore text that is not a URL. */ }
  }
  return null;
}

function collectorCandidates(root) {
  const values = [...root.querySelectorAll('a[href]')].map(anchor => anchor.href);
  values.push(...((root.innerText || '').match(/https:\/\/[^\s<>"']+/gi) || []));
  return values;
}

async function submitDleThanks({endpoint, newsId}) {
  const response = await fetch(endpoint, {
    method: 'POST', credentials: 'same-origin', redirect: 'error', cache: 'no-store',
    headers: {'content-type': 'application/x-www-form-urlencoded;charset=UTF-8'},
    body: new URLSearchParams({thanks: 'tanksForNews', news_id: newsId}).toString()
  });
  return {status: response.status, body: await response.text()};
}

async function sendDleThanks(page, endpoint) {
  const newsId = articleId(page.url());
  if (!newsId) return false;
  const result = await page.evaluate(submitDleThanks, {
    endpoint: new URL(endpoint, page.url()).href, newsId
  });
  const status = typeof result === 'number' ? result : result.status;
  if (status < 200 || status >= 300) throw new ReaderFailure('landing_unavailable');
  return {body: typeof result === 'object' ? result.body : null};
}

function replaceContent(root, html) {
  root.innerHTML = html;
}

function hasLockedLinks(root, lockSelector) {
  return root.matches(lockSelector) || Boolean(root.querySelector(lockSelector));
}

function siteAdapter({siteId, origins, bodySelector, selectArticle,
  lockSelector = '#thx [onclick*="tanksForNews"]', thanksEndpoint = '/engine/ajax/thanks.php', sendThanks,
  loginPath = '/', loggedInCheck, thanksResponseTarget}) {
  async function select(page, selection) {
    if (selectArticle) return selectArticle(page, selection);
    const id = articleId(page.url());
    if (!id || (selection.sourceVariantKey && selection.sourceVariantKey !== siteId + ':' + id)) return null;
    return page.locator(bodySelector);
  }

  return {siteId, origins, bodySelector, lockSelector,
    login: (page, account, origin, freshLogin, timeoutMs) => login(page, account, origin, freshLogin, loginPath, loggedInCheck, timeoutMs),
    async readCollectorUrl(page, selection, type) {
      const root = await select(page, selection);
      if (!root || await root.count() !== 1) return null;
      return collectorUrl(await root.evaluate(collectorCandidates), type);
    },
    async readArticle(page, selection, {allowThanks = true} = {}) {
    let root = await select(page, selection);
    if (!root || !allowThanks || thanksEndpoint === null || await root.count() !== 1
      || (await readLinks(root, lockSelector)).length) return root;
    if (!lockSelector || !await root.evaluate(hasLockedLinks, lockSelector)) return root;
    const thanked = sendThanks
      ? await sendThanks(page, selection, root)
      : await sendDleThanks(page, thanksEndpoint);
    if (!thanked) return root;
    if (thanksResponseTarget !== undefined) {
      if (typeof thanked.body !== 'string') throw new ReaderFailure('landing_unavailable');
      const target = thanksResponseTarget ? root.locator(thanksResponseTarget) : root;
      if (await target.count() !== 1) throw new ReaderFailure('landing_unavailable');
      await target.evaluate(replaceContent, thanked.body);
      return root;
    }
    const target = page.url();
    checkResponse(await page.goto(target, {waitUntil: 'domcontentloaded'}), 'landing_unavailable');
    if (page.url() !== target) return null;
    root = await select(page, selection);
    return root;
  }};
}

function isArchiveUrl(url) {
  let pathname;
  try { pathname = decodeURIComponent(url.pathname); } catch { pathname = url.pathname; }
  return /\.(?:rar|rev)\/?$/i.test(pathname) || (['filestore.me', 'terabytez.org'].includes(url.hostname)
    && /^\/[a-z0-9]{12}\/?$/i.test(pathname) && !url.search);
}

async function readLinks(root, lockSelector) {
  if (!root || await root.count() !== 1) return [];
  const candidates = await root.evaluate(linkCandidates, lockSelector);
  return [...new Set(candidates.filter(value => isArchiveUrl(new URL(value))))];
}

module.exports = {siteAdapter, articleId, collectorUrl, hasChallenge, isArchiveUrl, readLinks};
