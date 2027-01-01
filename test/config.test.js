const assert = require('node:assert/strict');
const test = require('node:test');

function validEnv() {
  return {
    FOLLOW_ENABLED: 'true',
    FOLLOW_SERVER_HOST: '127.0.0.1',
    FOLLOW_SERVER_PORT: '3210',
    JSPIDER_FOLLOW_API_TOKEN: 'jaspider-secret',
    FOLLOW_WEB_USERNAME: 'operator',
    FOLLOW_WEB_PASSWORD: 'web-secret',
    DATABASE_URL: 'postgres://follow:db-secret@127.0.0.1:5432/follow_test',
    FOLLOW_AUTOMATION_ENABLED: 'true',
    FOLLOW_AUTOMATION_CRON: '*/5 * * * *',
    FOLLOW_TIMEZONE: 'Europe/Rome',
    FOLLOW_SITE_SCAN_INTERVAL_HOURS: '6',
    FOLLOW_EMBY_CHECK_INTERVAL_MINUTES: '15',
    FOLLOW_JUSTWATCH_INTERVAL_HOURS: '24',
    FOLLOW_LANDING_ATTEMPTS: '3',
    FOLLOW_LANDING_ATTEMPT_TIMEOUT_MS: '60000',
    FOLLOW_LOG_LEVEL: 'info',
    FOLLOW_LOG_OUTPUT: 'stdout',
    TASKFLOW_BASE_URL: 'https://taskflow.example',
    TASKFLOW_ADMIN_TOKEN: 'taskflow-secret',
    FOLLOW_TASKFLOW_TIMEOUT_MS: '10000',
    FOLLOW_BROWSER_EXECUTABLE_PATH: 'C:\\Brave\\brave.exe',
    FOLLOW_BROWSER_RUNTIME_DIR: 'C:\\follow\\runtime',
    FOLLOW_BROWSER_PROFILE_DIR: 'C:\\follow\\profile',
    FOLLOW_BROWSER_LAUNCH_TIMEOUT_MS: '30000',
    FOLLOW_BROWSER_ACTION_TIMEOUT_MS: '10000',
    FOLLOW_BROWSER_NAVIGATION_TIMEOUT_MS: '20000',
    FOLLOW_PRIVATE_LIBRARIES_TIMEOUT_MS: '300000',
    FOLLOW_SITES_CREDENTIALS_FILE: 'C:\\follow\\config\\sites.json',
    FOLLOW_EMBY_BASE_URL: 'https://emby.example',
    FOLLOW_EMBY_API_TOKEN: 'emby-secret',
    FOLLOW_EMBY_TIMEOUT_MS: '10000',
    FOLLOW_TMDB_BASE_URL: 'https://api.themoviedb.org',
    FOLLOW_TMDB_API_TOKEN: 'tmdb-secret',
    FOLLOW_TMDB_TIMEOUT_MS: '10000',
    FOLLOW_JUSTWATCH_BASE_URL: 'https://apis.justwatch.com',
    FOLLOW_JUSTWATCH_TIMEOUT_MS: '30000',
    FOLLOW_JUSTWATCH_THROTTLE_MS: '700',
    FOLLOW_TELEGRAM_BOT_TOKEN: 'telegram-secret',
    FOLLOW_TELEGRAM_CHAT_ID: '123456',
    FOLLOW_TELEGRAM_DELIVERY_TIMEOUT_MS: '10000'
  };
}

test('loadConfig returns the complete immutable runtime contract', () => {
  const {loadConfig} = require('../src/config');
  const config = loadConfig(validEnv());

  assert.deepEqual(config.scheduler, {
    enabled: true,
    cron: '*/5 * * * *',
    timezone: 'Europe/Rome',
    siteScanIntervalHours: 6,
    siteWaitDays: 7,
    embyCheckIntervalMinutes: 15,
    justWatchIntervalHours: 24
  });
  assert.equal(config.server.port, 3210);
  assert.equal(config.browser.attempts, 3);
  assert.equal(config.browser.loginTimeoutMs, 60_000);
  assert.equal(config.browser.navigationTimeoutMs, 20_000);
  assert.equal(config.browser.http502RetryDelayMs, 60_000);
  assert.equal(config.database.url, validEnv().DATABASE_URL);
  assert.equal(config.taskflow.baseUrl, 'https://taskflow.example');
  assert.equal(config.emby.apiToken, 'emby-secret');
  assert.equal(config.tmdb.apiToken, 'tmdb-secret');
  assert.equal(config.justwatch.throttleMs, 700);
  assert.equal(config.telegram.chatId, '123456');
  assert.equal(config.sites.credentialsFile, 'C:\\follow\\config\\sites.json');
  assert.equal(Object.isFrozen(config), true);
  assert.equal(Object.isFrozen(config.scheduler), true);
});

test('config exposes only the safe process values needed by the private Brave runtime', () => {
  const {loadConfig} = require('../src/config');
  const config = loadConfig({...validEnv(), PATH: '/usr/bin', HOME: '/srv/follow',
    LD_LIBRARY_PATH: '/usr/local/lib', UNRELATED_SECRET: 'do-not-copy'});
  assert.deepEqual(config.browser.environment, {PATH: '/usr/bin', HOME: '/srv/follow',
    LD_LIBRARY_PATH: '/usr/local/lib'});
});

test('loadConfig requires every operational value instead of hiding defaults', () => {
  const {loadConfig} = require('../src/config');
  for (const key of Object.keys(validEnv())) {
    const env = validEnv();
    delete env[key];
    assert.throws(() => loadConfig(env), new RegExp(`follow_config_invalid:${key}`), key);
  }
});

test('loadConfig rejects invalid booleans, numbers, URLs, cron, timezone and log settings', () => {
  const {loadConfig} = require('../src/config');
  const invalidCases = [
    ['FOLLOW_ENABLED', 'yes'],
    ['FOLLOW_SERVER_PORT', '0'],
    ['FOLLOW_SITE_SCAN_INTERVAL_HOURS', '0'],
    ['FOLLOW_SITE_WAIT_DAYS', '0'],
    ['FOLLOW_LANDING_ATTEMPTS', '1.5'],
    ['FOLLOW_BROWSER_LOGIN_TIMEOUT_MS', '0'],
    ['FOLLOW_BROWSER_LOGIN_TIMEOUT_MS', '2147483648'],
    ['FOLLOW_LANDING_502_RETRY_DELAY_MS', '0'],
    ['FOLLOW_LANDING_502_RETRY_DELAY_MS', '2147483648'],
    ['TASKFLOW_BASE_URL', 'https://user:pass@taskflow.example/path'],
    ['FOLLOW_AUTOMATION_CRON', 'not a cron'],
    ['FOLLOW_TIMEZONE', 'Mars/Olympus'],
    ['FOLLOW_LOG_LEVEL', 'trace'],
    ['FOLLOW_LOG_OUTPUT', 'database']
  ];
  for (const [key, value] of invalidCases) {
    assert.throws(() => loadConfig({...validEnv(), [key]: value}),
      new RegExp(`follow_config_invalid:${key}`), `${key}=${value}`);
  }
});

test('maintenance and the private operator port opt in without changing existing env files', () => {
  const {loadConfig} = require('../src/config');
  const defaults = loadConfig(validEnv()).server;
  assert.equal(defaults.maintenance, false);
  assert.equal(defaults.operatorPort, null);
  const configured = loadConfig({...validEnv(), FOLLOW_MAINTENANCE_MODE: 'true', FOLLOW_OPERATOR_PORT: '3211'}).server;
  assert.equal(configured.maintenance, true);
  assert.equal(configured.operatorPort, 3211);
  assert.throws(() => loadConfig({...validEnv(), FOLLOW_OPERATOR_PORT: '3210'}), /FOLLOW_OPERATOR_PORT/);
  assert.throws(() => loadConfig({...validEnv(), FOLLOW_MAINTENANCE_MODE: 'yes'}), /FOLLOW_MAINTENANCE_MODE/);
});

test('a configured default site wait can include a fraction of a day', () => {
  const {loadConfig} = require('../src/config');
  assert.equal(loadConfig({...validEnv(), FOLLOW_SITE_WAIT_DAYS: '6.5'}).scheduler.siteWaitDays, 6.5);
});

test('login timeout can be configured independently of navigation and landing-read timeouts', () => {
  const {loadConfig} = require('../src/config');
  const {browser} = loadConfig({...validEnv(), FOLLOW_BROWSER_LOGIN_TIMEOUT_MS: '45000'});
  assert.equal(browser.loginTimeoutMs, 45_000);
  assert.equal(browser.navigationTimeoutMs, 20_000);
  assert.equal(browser.attemptTimeoutMs, 60_000);
});

test('HTTP 502 retry delay can be set in the environment', () => {
  const {loadConfig} = require('../src/config');
  assert.equal(loadConfig({...validEnv(), FOLLOW_LANDING_502_RETRY_DELAY_MS: '20000'}).browser.http502RetryDelayMs, 20_000);
});

module.exports = {validEnv};
