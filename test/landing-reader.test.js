const assert = require('node:assert/strict');
const test = require('node:test');

function page() {
  let current = 'about:blank';
  return {
    url: () => current,
    mainFrame() { return this; },
    async route() {}, async unroute() {},
    async goto(url) { current = url; return {ok: () => true, status: () => 200}; },
    async evaluate() { return false; },
    locator() { return {}; }
  };
}

function options(overrides = {}) {
  const logs = [];
  const adapter = {
    siteId: 'fixture', origins: ['https://fixture.example'],
    async login() {}, async readArticle() { return {}; },
    async readLinks() { return ['https://files.example/new.rar']; }
  };
  return {logs, value: {
    sites: new Map([['fixture', adapter]]),
    accounts: {fixture: {enabled: true, status: 'compatible', origins: adapter.origins,
      login: {identifier: 'operator', identifierType: 'username', password: 'secret'}}},
    attempts: 3, attemptTimeoutMs: 100,
    logger: Object.fromEntries(['debug', 'info', 'warn', 'error'].map(level =>
      [level, (message, context) => logs.push({level, message, context})])),
    ...overrides
  }};
}

const input = {siteId: 'fixture', sourceVariantKey: 'one', quality: '1080p',
  articleUrl: 'https://fixture.example/article',
  deliveryPath: {type: 'direct', lastUnlockedUrl: 'https://fixture.example/article'}};

test('reader retries ProcessSingleton and succeeds on the next attempt', async () => {
  let calls = 0;
  const setup = options({sessionManager: async (siteId, identifier, action) => {
    calls++;
    if (calls === 1) throw new Error('Failed to create a ProcessSingleton for your profile directory');
    return action(page());
  }});
  const {createLandingReader} = require('../src/browser/landing-reader');
  assert.deepEqual(await createLandingReader(setup.value).readLanding(input),
    {links: ['https://files.example/new.rar']});
  assert.equal(calls, 2);
});

test('reader reports attempts actually made and the failing stage', async () => {
  const setup = options({sessionManager: async (siteId, identifier, action) => action(page())});
  setup.value.sites.get('fixture').login = async () => { throw new Error('login exploded'); };
  const {createLandingReader} = require('../src/browser/landing-reader');
  const result = await createLandingReader(setup.value).readLanding(input);
  assert.equal(result.code, 'landing_unavailable');
  assert.equal(result.attempts, 1);
  assert.deepEqual(result.diagnostic, {stage: 'login', name: 'Error', message: 'login exploded'});
  const failure = setup.logs.find(entry => entry.level === 'error');
  assert.equal(failure.context.attempts, 1);
  assert.equal(failure.context.stage, 'login');
});

test('reader unlocks the selected direct article before reading archives', async () => {
  let unlocked = false;
  const setup = options({attempts: 1,
    sessionManager: async (siteId, identifier, action) => action(page())});
  const adapter = setup.value.sites.get('fixture');
  adapter.readArticle = async (browserPage, selection, readOptions = {}) => {
    if (readOptions.allowThanks !== false) unlocked = true;
    return {};
  };
  adapter.readLinks = async () => unlocked ? ['https://files.example/new.rar'] : [];

  const {createLandingReader} = require('../src/browser/landing-reader');
  assert.deepEqual(await createLandingReader(setup.value).readLanding(input),
    {links: ['https://files.example/new.rar']});
});

test('reader unlocks the source article before resolving its collector', async () => {
  let unlocked = false;
  const collector = 'https://lficrypt.org/NEWLANDING1.html';
  const browserPage = page();
  browserPage.locator = () => ({
    count: async () => 1,
    evaluate: async () => ['https://files.example/new.rar']
  });
  const setup = options({attempts: 1,
    sessionManager: async (siteId, identifier, action) => action(browserPage)});
  const adapter = setup.value.sites.get('fixture');
  adapter.readArticle = async (page, selection, readOptions = {}) => {
    if (readOptions.allowThanks !== false) unlocked = true;
    return {};
  };
  adapter.readCollectorUrl = async () => unlocked ? collector : null;

  const request = {...input, deliveryPath: {
    type: 'lficrypt', lastUnlockedUrl: 'https://lficrypt.org/OLDLANDING1.html'
  }};
  const {createLandingReader} = require('../src/browser/landing-reader');
  assert.deepEqual(await createLandingReader(setup.value).readLanding(request), {
    links: ['https://files.example/new.rar'], landingUrl: collector, landingChanged: true
  });
});
