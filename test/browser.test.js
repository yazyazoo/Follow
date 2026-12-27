const assert = require('node:assert/strict');
const {mkdtemp, readFile, writeFile, rm} = require('node:fs/promises');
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

test('a queued session waits until Brave releases the persistent profile', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'follow-profile-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  let launches = 0;
  const chromium = {async launchPersistentContext(profile) {
    const lock = path.join(profile, 'SingletonLock');
    if (launches > 0) {
      try {
        await readFile(lock);
        throw new Error('Failed to create a ProcessSingleton for the profile');
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }
    launches++;
    await writeFile(lock, 'fixture');
    const page = {url: () => 'about:blank', evaluate: async () => true};
    return {pages: () => [page], setDefaultTimeout() {}, setDefaultNavigationTimeout() {},
      async close() { setTimeout(() => rm(lock, {force: true}), 25); }};
  }};
  const {createSessionManager} = require('../src/browser/session-manager');
  const withSession = createSessionManager({
    chromium, executablePath: path.join(dir, 'brave'), runtimeDir: dir,
    profileDir: path.join(dir, 'profiles'), launchTimeoutMs: 1000,
    actionTimeoutMs: 100, navigationTimeoutMs: 100, environment: {}
  });

  const values = await Promise.all([
    withSession('fixture', 'operator', async () => 'first'),
    withSession('fixture', 'operator', async () => 'second')
  ]);

  assert.deepEqual(values, ['first', 'second']);
  assert.equal(launches, 2);
});

test('ProcessSingleton and profile-in-use launch failures are temporary', () => {
  const {isTemporaryBrowserError} = require('../src/browser/session-manager');
  assert.equal(isTemporaryBrowserError(new Error('Failed to create a ProcessSingleton for your profile directory')), true);
  assert.equal(isTemporaryBrowserError(new Error('profile already in use by another Chromium instance')), true);
});

test('profile lock inspection errors are not mistaken for a released profile', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'follow-profile-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  const filesystem = require('node:fs/promises');
  const originalLstat = filesystem.lstat;
  const denied = Object.assign(new Error('permission denied'), {code: 'EACCES'});
  let launches = 0;
  filesystem.lstat = async () => { throw denied; };
  try {
    const {createSessionManager} = require('../src/browser/session-manager');
    const withSession = createSessionManager({
      chromium: {async launchPersistentContext() { launches++; }},
      executablePath: path.join(dir, 'brave'), runtimeDir: dir, profileDir: dir,
      launchTimeoutMs: 100, actionTimeoutMs: 100, navigationTimeoutMs: 100, environment: {}
    });
    await assert.rejects(withSession('fixture', 'operator', async () => 'unused'),
      error => error.code === 'EACCES');
    assert.equal(launches, 0);
  } finally {
    filesystem.lstat = originalLstat;
  }
});

test('runtime environment prepends only private Brave library paths', () => {
  const {browserEnvironment} = require('../src/browser/runtime-env');
  const env = browserEnvironment({runtimeDir: '/runtime/brave', arch: 'x64', baseEnv: {PATH: '/bin', LD_LIBRARY_PATH: '/old'}});
  assert.equal(env.PATH, '/bin');
  assert.match(env.LD_LIBRARY_PATH, /^\/runtime\/brave\/lib\/usr\/lib\/x86_64-linux-gnu:/);
  assert.match(env.LD_LIBRARY_PATH, /:\/old$/);
});

test('Linux Brave uses the private runtime as HOME instead of an inherited root directory', () => {
  const {browserEnvironment} = require('../src/browser/runtime-env');
  const baseEnv = {HOME: '/root', PATH: '/bin'};
  const options = {runtimeDir: '/runtime/brave', arch: 'x64', baseEnv};
  const env = browserEnvironment({...options, platform: 'linux'});
  assert.equal(env.HOME, '/runtime/brave');
  assert.equal(env.PATH, '/bin');
  assert.equal(baseEnv.HOME, '/root');
  assert.equal(browserEnvironment({...options, platform: 'win32'}).HOME, '/root');
});
