const assert = require('node:assert/strict');
const {mkdtemp, writeFile, rm, symlink, lstat} = require('node:fs/promises');
const {tmpdir} = require('node:os');
const path = require('node:path');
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
const collector = 'https://lficrypt.org/NEWLANDING1.html';
const collectorInput = {...input, deliveryPath: {
  type: 'lficrypt', lastUnlockedUrl: 'https://lficrypt.org/OLDLANDING1.html'
}};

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

test('a failed Brave launch retries only after its profile lock is released', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'follow-reader-'));
  let release;
  t.after(() => clearTimeout(release));
  t.after(() => rm(dir, {recursive: true, force: true}));
  const windows = process.platform === 'win32';
  let launches = 0;
  const setup = options({
    executablePath: path.join(dir, 'brave'), profileDir: dir, launchTimeoutMs: 1000,
    actionTimeoutMs: 100, navigationTimeoutMs: 100, environment: {},
    chromium: {async launchPersistentContext(profile) {
      const lock = path.join(profile, 'SingletonLock');
      if (++launches === 1) {
        if (windows) await writeFile(lock, 'fixture');
        else await symlink('fixture-host-23456', lock);
        release = setTimeout(() => rm(lock, {force: true}), 150);
        throw new Error('Opening in existing browser session. The profile is already in use.\n<launched> pid=12345');
      }
      await assert.rejects(lstat(lock), {code: 'ENOENT'});
      const browserPage = page();
      browserPage.evaluate = async fn => fn.name === 'isBrave';
      return {pages: () => [browserPage], setDefaultTimeout() {}, setDefaultNavigationTimeout() {},
        async close() {}};
    }}
  });
  const {createLandingReader} = require('../src/browser/landing-reader');
  assert.deepEqual(await createLandingReader(setup.value).readLanding(input),
    {links: ['https://files.example/new.rar']});
  assert.equal(launches, 2);
  assert.ok(setup.logs.some(({message, context}) => message === 'landing_phase_failed'
    && context.attempt === 1 && context.stage === 'launch' && context.browserPid === 12345));
  const retryEvents = setup.logs.filter(({context}) => context.attempt === 2).map(({message}) => message);
  assert.deepEqual(retryEvents, ['brave_profile_busy', 'brave_profile_released', 'brave_launch_start',
    'brave_launched', 'brave_close_start', 'brave_context_closed', 'landing_read']);
  const busy = setup.logs.find(({message}) => message === 'brave_profile_busy');
  assert.equal(busy.context.lockPid, windows ? undefined : 23456);
});

test('a profile release timeout consumes the configured attempts before reporting failure', async () => {
  const {ReaderFailure} = require('../src/browser/session-manager');
  const {createLandingReader} = require('../src/browser/landing-reader');
  const setup = options({sessionManager: async () => { throw new ReaderFailure('browser_profile_release_timeout'); }});
  const result = await createLandingReader(setup.value).readLanding(input);
  assert.equal(result.code, 'browser_profile_release_timeout');
  assert.equal(result.attempts, 3);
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

  const {createLandingReader} = require('../src/browser/landing-reader');
  assert.deepEqual(await createLandingReader(setup.value).readLanding(collectorInput), {
    links: ['https://files.example/new.rar'], landingUrl: collector, landingChanged: true
  });
});

for (const [expected, destination, status, challenge] of [
  ['landing_redirected', 'https://lficrypt.org/DIFFERENT1.html', 200, false],
  ['landing_challenge', collector, 200, true],
  ['landing_temporarily_unavailable', collector, 503, false]
]) test('validates collector navigation before reading links: ' + expected, async () => {
  const browserPage = page();
  const goto = browserPage.goto;
  browserPage.goto = async url => {
    if (url !== collector) return goto(url);
    await goto(destination);
    return {ok: () => status === 200, status: () => status};
  };
  browserPage.evaluate = async () => challenge && browserPage.url() === collector;
  let readArchives = false;
  browserPage.locator = () => {
    readArchives = true;
    return {count: async () => 1, evaluate: async () => ['https://files.example/new.rar']};
  };
  const setup = options({attempts: 1, sessionManager: async (_site, _account, action) => action(browserPage)});
  setup.value.sites.get('fixture').readCollectorUrl = async () => collector;
  const {createLandingReader} = require('../src/browser/landing-reader');
  const result = await createLandingReader(setup.value).readLanding(collectorInput);
  assert.equal(result.code, expected);
  assert.equal(readArchives, false);
  if (status === 503) {
    assert.ok(setup.logs.some(({message, context}) => message === 'landing_phase_failed'
      && context.stage === 'landing_navigation' && context.httpStatus === 503));
  }
});
