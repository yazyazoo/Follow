const fs = require('node:fs/promises');
const path = require('node:path');
const {createHash} = require('node:crypto');

class ReaderFailure extends Error {
  constructor(code, {httpStatus, cause} = {}) {
    super(code, {cause});
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

const networkErrors = new Set(['ERR_CONNECTION_RESET', 'ERR_CONNECTION_REFUSED', 'ERR_CONNECTION_CLOSED',
  'ERR_CONNECTION_ABORTED', 'ERR_CONNECTION_TIMED_OUT', 'ERR_TIMED_OUT', 'ERR_NAME_NOT_RESOLVED',
  'ERR_NETWORK_CHANGED', 'ERR_INTERNET_DISCONNECTED', 'ERR_ADDRESS_UNREACHABLE', 'ERR_EMPTY_RESPONSE',
  'ERR_PROXY_CONNECTION_FAILED', 'ERR_TUNNEL_CONNECTION_FAILED', 'ERR_HTTP2_PROTOCOL_ERROR']);

function browserNetworkCode(error) {
  return /^(?:page\.goto: )?net::(ERR_[A-Z0-9_]+)\b/.exec(error?.message)?.[1];
}

function isBrowserProfileInUse(error) {
  return /ProcessSingleton|Opening in existing browser session|profile(?: directory)? (?:is )?already in use/i
    .test(error?.message || '');
}

function isTemporaryBrowserError(error) {
  return error?.name === 'TimeoutError' || networkErrors.has(browserNetworkCode(error))
    || isBrowserProfileInUse(error);
}

function checkResponse(response, failureCode) {
  if (response?.ok()) return;
  const status = response?.status?.();
  if (status === 429 || (status >= 500 && status <= 599)) {
    throw new ReaderFailure('landing_temporarily_unavailable', {httpStatus: status});
  }
  throw new ReaderFailure(failureCode || `landing_http_${status || 'unknown'}`, {httpStatus: status});
}

async function profileLockPid(lock) {
  // Chromium on Linux stores the PID at the end of the SingletonLock symlink target.
  const target = await fs.readlink(lock).catch(() => '');
  const pid = /-(\d+)$/.exec(target)?.[1];
  return pid ? Number(pid) : undefined;
}

async function waitForProfileRelease(lock, timeoutMs, debug, phase) {
  const startedAt = performance.now();
  const deadline = startedAt + timeoutMs;
  let waiting = false;
  let lockPid;
  while (true) {
    try {
      await fs.lstat(lock);
    } catch (error) {
      if (error?.code === 'ENOENT') {
        if (waiting) debug('brave_profile_released', {
          phase, lockPid, elapsedMs: Math.round(performance.now() - startedAt)
        });
        return;
      }
      throw error;
    }
    if (!waiting) {
      waiting = true;
      lockPid = await profileLockPid(lock);
      debug('brave_profile_busy', {phase, lockPid, timeoutMs});
    }
    const remaining = deadline - performance.now();
    if (remaining <= 0) {
      const error = new ReaderFailure('browser_profile_release_timeout');
      error.followStage = 'profile_release';
      throw error;
    }
    await new Promise(resolve => setTimeout(resolve, Math.min(50, Math.max(1, remaining))));
  }
}

async function isBrave() {
  return typeof navigator.brave?.isBrave === 'function' && await navigator.brave.isBrave() === true;
}

function createSessionManager({chromium, executablePath, profileDir, logger,
  launchTimeoutMs, actionTimeoutMs, navigationTimeoutMs, environment}) {
  const activeProfiles = new Map();

  async function open(profile, action, debug) {
    if (!executablePath || (!path.isAbsolute(executablePath) && !path.win32.isAbsolute(executablePath)
      && !path.posix.isAbsolute(executablePath))) throw new ReaderFailure('browser_not_configured');
    await fs.mkdir(profile, {recursive: true, mode: 0o700});
    const lock = path.join(profile, 'SingletonLock');
    await waitForProfileRelease(lock, launchTimeoutMs, debug, 'before_launch');
    let context;
    try {
      const browser = chromium || require('playwright-core').chromium;
      const launchStartedAt = performance.now();
      debug('brave_launch_start', {timeoutMs: launchTimeoutMs});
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
      const launchElapsedMs = Math.round(performance.now() - launchStartedAt);
      debug('brave_launched', {elapsedMs: launchElapsedMs, lockPid: await profileLockPid(lock)});
      context.setDefaultTimeout(actionTimeoutMs);
      context.setDefaultNavigationTimeout(navigationTimeoutMs);
      const page = context.pages()[0] || await context.newPage();
      if (page.url() !== 'about:blank') await page.goto('about:blank');
      if (!await page.evaluate(isBrave)) throw new ReaderFailure('brave_required');
      return await action(page, context);
    } finally {
      if (context) {
        const closeStartedAt = performance.now();
        debug('brave_close_start');
        try {
          await context.close();
        } catch (error) {
          if (error && typeof error === 'object') error.followStage = 'close';
          throw error;
        }
        debug('brave_context_closed', {elapsedMs: Math.round(performance.now() - closeStartedAt)});
        await waitForProfileRelease(lock, launchTimeoutMs, debug, 'after_close');
      }
    }
  }

  return async function withSession(siteId, identifier, action, attempt) {
    const accountKey = createHash('sha256').update(identifier).digest('hex');
    const profile = path.join(profileDir, siteId, accountKey);
    const debug = (message, details) => logger?.debug(message, {siteId, attempt, workerPid: process.pid, ...details});
    const previous = activeProfiles.get(profile);
    if (previous) debug('brave_session_queued');
    const run = (previous || Promise.resolve()).then(() => open(profile, action, debug));
    const settled = run.catch(() => {});
    activeProfiles.set(profile, settled);
    try {
      return await run;
    } finally {
      if (activeProfiles.get(profile) === settled) activeProfiles.delete(profile);
    }
  };
}

module.exports = {createSessionManager, ReaderFailure, browserNetworkCode, isBrowserProfileInUse,
  isTemporaryBrowserError, checkResponse};
