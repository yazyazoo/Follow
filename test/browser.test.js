const assert = require('node:assert/strict');
const {mkdtemp, rm} = require('node:fs/promises');
const path = require('node:path');
const {tmpdir} = require('node:os');
const test = require('node:test');

test('session manager finishes context closure before returning an action error', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'follow-profile-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  const order = [];
  const page = {url: () => 'about:blank', evaluate: async () => true};
  const chromium = {async launchPersistentContext() {
    return {pages: () => [page], setDefaultTimeout() {}, setDefaultNavigationTimeout() {},
      async close() { await new Promise(resolve => setImmediate(resolve)); order.push('closed'); }};
  }};
  const {createSessionManager} = require('../src/browser/session-manager');
  const withSession = createSessionManager({
    chromium, executablePath: path.join(dir, 'brave'), runtimeDir: dir, profileDir: dir,
    launchTimeoutMs: 100, actionTimeoutMs: 100, navigationTimeoutMs: 100, environment: {}
  });
  await assert.rejects(withSession('fixture', 'operator', async () => {
    order.push('action');
    throw new Error('failed');
  }), /failed/);
  order.push('returned');
  assert.deepEqual(order, ['action', 'closed', 'returned']);
});

test('ProcessSingleton and profile-in-use launch failures are temporary', () => {
  const {isTemporaryBrowserError} = require('../src/browser/session-manager');
  assert.equal(isTemporaryBrowserError(new Error('Failed to create a ProcessSingleton for your profile directory')), true);
  assert.equal(isTemporaryBrowserError(new Error('profile already in use by another Chromium instance')), true);
});

test('runtime environment prepends only private Brave library paths', () => {
  const {browserEnvironment} = require('../src/browser/runtime-env');
  const env = browserEnvironment({runtimeDir: '/runtime/brave', arch: 'x64', baseEnv: {PATH: '/bin', LD_LIBRARY_PATH: '/old'}});
  assert.equal(env.PATH, '/bin');
  assert.match(env.LD_LIBRARY_PATH, /^\/runtime\/brave\/lib\/usr\/lib\/x86_64-linux-gnu:/);
  assert.match(env.LD_LIBRARY_PATH, /:\/old$/);
});
