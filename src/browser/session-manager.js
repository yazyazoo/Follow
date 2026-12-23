const fs = require('node:fs/promises');
const path = require('node:path');
const {createHash} = require('node:crypto');

class ReaderFailure extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

const networkErrors = new Set(['ERR_CONNECTION_RESET', 'ERR_CONNECTION_REFUSED', 'ERR_CONNECTION_CLOSED',
  'ERR_CONNECTION_ABORTED', 'ERR_CONNECTION_TIMED_OUT', 'ERR_TIMED_OUT', 'ERR_NAME_NOT_RESOLVED',
  'ERR_NETWORK_CHANGED', 'ERR_INTERNET_DISCONNECTED', 'ERR_ADDRESS_UNREACHABLE', 'ERR_EMPTY_RESPONSE',
  'ERR_PROXY_CONNECTION_FAILED', 'ERR_TUNNEL_CONNECTION_FAILED', 'ERR_HTTP2_PROTOCOL_ERROR']);

function isTemporaryBrowserError(error) {
  const message = String(error?.message || '');
  const code = /^(?:page\.goto: )?net::(ERR_[A-Z0-9_]+)\b/.exec(message)?.[1];
  return error?.name === 'TimeoutError' || networkErrors.has(code)
    || /ProcessSingleton|profile (?:directory )?already in use/i.test(message);
}

async function waitForProfileRelease(profile, timeoutMs) {
  const lock = path.join(profile, 'SingletonLock');
  const deadline = Date.now() + timeoutMs;
  while (true) {
    try {
      await fs.lstat(lock);
    } catch (error) {
      if (error?.code === 'ENOENT') return;
      throw error;
    }
    if (Date.now() >= deadline) throw new ReaderFailure('browser_profile_release_timeout');
    await new Promise(resolve => setTimeout(resolve, Math.min(50,
      Math.max(1, deadline - Date.now()))));
  }
}

async function isBrave() {
  return typeof navigator.brave?.isBrave === 'function' && await navigator.brave.isBrave() === true;
}

function createSessionManager({chromium, executablePath, runtimeDir, profileDir,
  launchTimeoutMs, actionTimeoutMs, navigationTimeoutMs, environment}) {
  const activeProfiles = new Map();

  async function open(profile, action) {
    if (!executablePath || (!path.isAbsolute(executablePath) && !path.win32.isAbsolute(executablePath)
      && !path.posix.isAbsolute(executablePath))) throw new ReaderFailure('browser_not_configured');
    await fs.mkdir(profile, {recursive: true, mode: 0o700});
    await waitForProfileRelease(profile, launchTimeoutMs);
    let context;
    try {
      const browser = chromium || require('playwright-core').chromium;
      context = await browser.launchPersistentContext(profile, {
        executablePath,
        headless: true,
        timeout: launchTimeoutMs,
        chromiumSandbox: false,
        env: environment,
        ignoreDefaultArgs: [
          '--disable-background-networking', '--disable-component-update',
          '--disable-component-extensions-with-background-pages', '--disable-updater-scheduler',
          '--disable-popup-blocking', '--password-store=basic', '--use-mock-keychain'
        ]
      });
      context.setDefaultTimeout(actionTimeoutMs);
      context.setDefaultNavigationTimeout(navigationTimeoutMs);
      const page = context.pages()[0] || await context.newPage();
      if (page.url() !== 'about:blank') await page.goto('about:blank');
      if (!await page.evaluate(isBrave)) throw new ReaderFailure('brave_required');
      return await action(page, context);
    } finally {
      if (context) await context.close();
      await waitForProfileRelease(profile, launchTimeoutMs);
    }
  }

  return async function withSession(siteId, identifier, action) {
    const accountKey = createHash('sha256').update(identifier).digest('hex');
    const profile = path.join(profileDir, siteId, accountKey);
    const previous = activeProfiles.get(profile) || Promise.resolve();
    const run = previous.then(() => open(profile, action));
    const settled = run.catch(() => {});
    activeProfiles.set(profile, settled);
    try {
      return await run;
    } finally {
      if (activeProfiles.get(profile) === settled) activeProfiles.delete(profile);
    }
  };
}

module.exports = {createSessionManager, ReaderFailure, isTemporaryBrowserError};
