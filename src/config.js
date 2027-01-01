const path = require('node:path');
const cron = require('node-cron');
const {DEFAULT_SITE_WAIT_DAYS, isSiteWaitDays} = require('./domain/site-wait');

const LOG_LEVELS = new Set(['error', 'warn', 'info', 'debug']);
const LOG_OUTPUTS = new Set(['stdout', 'stderr']);

function invalid(name) {
  throw new Error(`follow_config_invalid:${name}`);
}

function required(env, name) {
  const value = env[name];
  if (typeof value !== 'string' || value.trim() === '') invalid(name);
  return value.trim();
}

function boolean(env, name) {
  const value = required(env, name);
  if (value === 'true') return true;
  if (value === 'false') return false;
  return invalid(name);
}

function integer(env, name, {allowZero = false, max} = {}) {
  const value = Number(required(env, name));
  if (!Number.isSafeInteger(value) || value < (allowZero ? 0 : 1) || (max && value > max)) invalid(name);
  return value;
}

function positiveNumber(env, name) {
  const value = Number(required(env, name));
  if (!Number.isFinite(value) || value <= 0) invalid(name);
  return value;
}

function siteWaitDays(env) {
  const name = 'FOLLOW_SITE_WAIT_DAYS';
  if (env[name] === undefined) return DEFAULT_SITE_WAIT_DAYS;
  const value = Number(required(env, name));
  if (!isSiteWaitDays(value)) return invalid(name);
  return value;
}

function baseUrl(env, name) {
  const raw = required(env, name);
  let url;
  try {
    url = new URL(raw);
  } catch {
    return invalid(name);
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password
    || url.search || url.hash || !['', '/'].includes(url.pathname)) invalid(name);
  return url.origin;
}

function databaseUrl(env) {
  const raw = required(env, 'DATABASE_URL');
  try {
    const url = new URL(raw);
    if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.hostname || !url.pathname.slice(1)) {
      invalid('DATABASE_URL');
    }
  } catch (error) {
    if (error.message === 'follow_config_invalid:DATABASE_URL') throw error;
    invalid('DATABASE_URL');
  }
  return raw;
}

function absolutePath(env, name) {
  const value = required(env, name);
  if (!path.isAbsolute(value) && !path.win32.isAbsolute(value) && !path.posix.isAbsolute(value)) invalid(name);
  return value;
}

function timezone(env) {
  const value = required(env, 'FOLLOW_TIMEZONE');
  try {
    new Intl.DateTimeFormat('en', {timeZone: value}).format();
  } catch {
    invalid('FOLLOW_TIMEZONE');
  }
  return value;
}

function cronExpression(env) {
  const value = required(env, 'FOLLOW_AUTOMATION_CRON');
  if (!cron.validate(value)) invalid('FOLLOW_AUTOMATION_CRON');
  return value;
}

function enumValue(env, name, values) {
  const value = required(env, name).toLowerCase();
  if (!values.has(value)) invalid(name);
  return value;
}

function deepFreeze(value) {
  for (const item of Object.values(value)) {
    if (item && typeof item === 'object' && !Object.isFrozen(item)) deepFreeze(item);
  }
  return Object.freeze(value);
}

function browserEnvironment(env) {
  const allowed = ['PATH', 'HOME', 'TMPDIR', 'TMP', 'TEMP', 'LANG', 'LC_ALL',
    'XDG_RUNTIME_DIR', 'LD_LIBRARY_PATH'];
  return Object.fromEntries(allowed.flatMap(name =>
    typeof env[name] === 'string' && env[name] ? [[name, env[name]]] : []));
}

function loadConfig(env = process.env) {
  const port = integer(env, 'FOLLOW_SERVER_PORT', {max: 65535});
  const operatorPort = env.FOLLOW_OPERATOR_PORT === undefined ? null
    : integer(env, 'FOLLOW_OPERATOR_PORT', {max: 65535});
  if (port === operatorPort) invalid('FOLLOW_OPERATOR_PORT');
  const config = {
    server: {
      enabled: boolean(env, 'FOLLOW_ENABLED'),
      host: required(env, 'FOLLOW_SERVER_HOST'),
      port, operatorPort,
      maintenance: env.FOLLOW_MAINTENANCE_MODE !== undefined && boolean(env, 'FOLLOW_MAINTENANCE_MODE'),
      apiToken: required(env, 'JSPIDER_FOLLOW_API_TOKEN'),
      webUsername: required(env, 'FOLLOW_WEB_USERNAME'),
      webPassword: required(env, 'FOLLOW_WEB_PASSWORD')
    },
    database: {url: databaseUrl(env)},
    scheduler: {
      enabled: boolean(env, 'FOLLOW_AUTOMATION_ENABLED'),
      cron: cronExpression(env),
      timezone: timezone(env),
      siteScanIntervalHours: positiveNumber(env, 'FOLLOW_SITE_SCAN_INTERVAL_HOURS'),
      siteWaitDays: siteWaitDays(env),
      embyCheckIntervalMinutes: positiveNumber(env, 'FOLLOW_EMBY_CHECK_INTERVAL_MINUTES'),
      justWatchIntervalHours: positiveNumber(env, 'FOLLOW_JUSTWATCH_INTERVAL_HOURS')
    },
    browser: {
      executablePath: absolutePath(env, 'FOLLOW_BROWSER_EXECUTABLE_PATH'),
      runtimeDir: absolutePath(env, 'FOLLOW_BROWSER_RUNTIME_DIR'),
      profileDir: absolutePath(env, 'FOLLOW_BROWSER_PROFILE_DIR'),
      launchTimeoutMs: integer(env, 'FOLLOW_BROWSER_LAUNCH_TIMEOUT_MS'),
      actionTimeoutMs: integer(env, 'FOLLOW_BROWSER_ACTION_TIMEOUT_MS'),
      navigationTimeoutMs: integer(env, 'FOLLOW_BROWSER_NAVIGATION_TIMEOUT_MS'),
      privateLibrariesTimeoutMs: integer(env, 'FOLLOW_PRIVATE_LIBRARIES_TIMEOUT_MS'),
      attempts: integer(env, 'FOLLOW_LANDING_ATTEMPTS'),
      attemptTimeoutMs: integer(env, 'FOLLOW_LANDING_ATTEMPT_TIMEOUT_MS'),
      http502RetryDelayMs: env.FOLLOW_LANDING_502_RETRY_DELAY_MS === undefined ? 60_000
        : integer(env, 'FOLLOW_LANDING_502_RETRY_DELAY_MS', {max: 2_147_483_647}),
      environment: browserEnvironment(env)
    },
    sites: {credentialsFile: absolutePath(env, 'FOLLOW_SITES_CREDENTIALS_FILE')},
    scraperTests: {
      samplesFile: env.FOLLOW_SCRAPER_TEST_CASES_FILE === undefined ? null
        : absolutePath(env, 'FOLLOW_SCRAPER_TEST_CASES_FILE'),
      gemini: {apiKey: env.GEMINI_API_KEY?.trim() || null, model: env.FOLLOW_GEMINI_MODEL?.trim() || null}
    },
    taskflow: {
      baseUrl: baseUrl(env, 'TASKFLOW_BASE_URL'),
      adminToken: required(env, 'TASKFLOW_ADMIN_TOKEN'),
      timeoutMs: integer(env, 'FOLLOW_TASKFLOW_TIMEOUT_MS')
    },
    emby: {
      baseUrl: baseUrl(env, 'FOLLOW_EMBY_BASE_URL'),
      apiToken: required(env, 'FOLLOW_EMBY_API_TOKEN'),
      timeoutMs: integer(env, 'FOLLOW_EMBY_TIMEOUT_MS')
    },
    tmdb: {
      baseUrl: baseUrl(env, 'FOLLOW_TMDB_BASE_URL'),
      apiToken: required(env, 'FOLLOW_TMDB_API_TOKEN'),
      timeoutMs: integer(env, 'FOLLOW_TMDB_TIMEOUT_MS')
    },
    justwatch: {
      baseUrl: baseUrl(env, 'FOLLOW_JUSTWATCH_BASE_URL'),
      timeoutMs: integer(env, 'FOLLOW_JUSTWATCH_TIMEOUT_MS'),
      throttleMs: integer(env, 'FOLLOW_JUSTWATCH_THROTTLE_MS', {allowZero: true})
    },
    telegram: {
      botToken: required(env, 'FOLLOW_TELEGRAM_BOT_TOKEN'),
      chatId: required(env, 'FOLLOW_TELEGRAM_CHAT_ID'),
      timeoutMs: integer(env, 'FOLLOW_TELEGRAM_DELIVERY_TIMEOUT_MS')
    },
    logging: {
      level: enumValue(env, 'FOLLOW_LOG_LEVEL', LOG_LEVELS),
      output: enumValue(env, 'FOLLOW_LOG_OUTPUT', LOG_OUTPUTS)
    }
  };

  return deepFreeze(config);
}

module.exports = {loadConfig};
