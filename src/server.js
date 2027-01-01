const {loadConfig} = require('./config');
const {createLogger} = require('./logging');
const {createDatabase} = require('./db');
const {FollowRepository} = require('./repository');
const {adapters} = require('./sites/registry');
const {createLandingReader} = require('./browser/landing-reader');
const {browserEnvironment} = require('./browser/runtime-env');
const {TaskflowClient} = require('./integrations/taskflow');
const {EmbyClient} = require('./integrations/emby');
const {TmdbClient} = require('./integrations/tmdb');
const {TelegramClient} = require('./integrations/telegram');
const {JustWatchClient} = require('./integrations/justwatch');
const {createSourceScanner} = require('./application/source-scanner');
const {createWorkflowRunner} = require('./application/workflow-runner');
const {createEmbyChecker} = require('./application/emby-checker');
const {createOrchestrator} = require('./application/orchestrator');
const {createScheduler} = require('./scheduler');
const {createApp} = require('./app');
const {createOperatorApp} = require('./api/snapshot');
const {createFollowSnapshot} = require('./snapshot');
const {importTcsFollowRows} = require('./import-tcs-follow');

function buildRuntime(config = loadConfig()) {
  const output = config.logging.output === 'stderr' ? value => console.error(value) : value => console.log(value);
  const logger = createLogger({level: config.logging.level, output});
  const database = createDatabase({url: config.database.url});
  const repository = new FollowRepository({db: database,
    siteWaitDays: config.scheduler.siteWaitDays, embyCheckIntervalMinutes: config.scheduler.embyCheckIntervalMinutes});
  const reader = createLandingReader({sites: adapters, credentialsFile: config.sites.credentialsFile,
    attempts: config.browser.attempts, attemptTimeoutMs: config.browser.attemptTimeoutMs,
    http502RetryDelayMs: config.browser.http502RetryDelayMs,
    executablePath: config.browser.executablePath, runtimeDir: config.browser.runtimeDir,
    profileDir: config.browser.profileDir, launchTimeoutMs: config.browser.launchTimeoutMs,
    actionTimeoutMs: config.browser.actionTimeoutMs,
    navigationTimeoutMs: config.browser.navigationTimeoutMs, loginTimeoutMs: config.browser.loginTimeoutMs,
    environment: browserEnvironment({runtimeDir: config.browser.runtimeDir, arch: process.arch,
      baseEnv: config.browser.environment}), logger});
  const taskflow = new TaskflowClient({baseUrl: config.taskflow.baseUrl,
    token: config.taskflow.adminToken, timeoutMs: config.taskflow.timeoutMs});
  const emby = new EmbyClient({baseUrl: config.emby.baseUrl,
    token: config.emby.apiToken, timeoutMs: config.emby.timeoutMs});
  const tmdb = new TmdbClient({baseUrl: config.tmdb.baseUrl,
    token: config.tmdb.apiToken, timeoutMs: config.tmdb.timeoutMs});
  const justwatch = new JustWatchClient(config.justwatch);
  const telegram = new TelegramClient(config.telegram);
  const scanner = createSourceScanner({repository, reader, logger});
  const runner = createWorkflowRunner({taskflow});
  const checker = createEmbyChecker({emby, tmdb});
  const orchestrator = createOrchestrator({repository, scanner, runner, checker, justwatch,
    notify: message => telegram.send(message), logger,
    siteScanIntervalHours: config.scheduler.siteScanIntervalHours,
    embyCheckIntervalMinutes: config.scheduler.embyCheckIntervalMinutes,
    justWatchIntervalHours: config.scheduler.justWatchIntervalHours});
  const scheduler = createScheduler({repository, orchestrator, cron: config.scheduler.cron,
    timezone: config.scheduler.timezone, logger});
  const activationNotifications = new Set();
  async function notifyActivation(message) {
    const delivery = telegram.send(message);
    activationNotifications.add(delivery);
    try { await delivery; }
    finally { activationNotifications.delete(delivery); }
  }
  const app = createApp({config, repository, orchestrator, checker, notify: notifyActivation, logger,
    importLegacy: rows => importTcsFollowRows({db: database, rows})});
  const operatorApp = config.server.operatorPort == null ? null : createOperatorApp({
    server: config.server, history: createFollowSnapshot({db: database}), logger
  });
  const drainNotifications = () => Promise.allSettled([...activationNotifications]);
  return {config, app, operatorApp, scheduler, database, logger, drainNotifications};
}

function listen(app, port, host) {
  return new Promise((resolve, reject) => {
    const server = app.listen(port, host, error => error ? reject(error) : resolve(server));
  });
}

function closeListener(server) {
  return new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
}

async function startServer({config, app, operatorApp, scheduler, database, logger, drainNotifications}) {
  if (!config.server.enabled) throw new Error('follow_disabled');

  const operatorServer = operatorApp ? await listen(operatorApp, config.server.operatorPort, '127.0.0.1') : null;
  let server;
  try {
    server = await listen(app, config.server.port, config.server.host);
  } catch (error) {
    if (operatorServer) await closeListener(operatorServer);
    throw error;
  }

  if (!config.server.maintenance) scheduler.start({automationEnabled: config.scheduler.enabled});
  logger.info('follow_started', {host: config.server.host, port: config.server.port,
    maintenance: config.server.maintenance, operatorPort: config.server.operatorPort});
  let stopping;
  async function finish() {
    await Promise.all([scheduler.stop(), closeListener(server), operatorServer && closeListener(operatorServer)]);
    await drainNotifications?.();
    await database.close();
    logger.info('follow_stopped');
  }
  return {server, operatorServer, logger, close: () => stopping ??= finish()};
}

async function main() {
  const runtime = await startServer(buildRuntime());
  const close = async signal => {
    try { await runtime.close(); process.exitCode = 0; }
    catch (error) { runtime.logger?.error('follow_shutdown_failed', {signal, detail: error.message});
      process.exitCode = 1; }
  };
  process.once('SIGINT', () => close('SIGINT'));
  process.once('SIGTERM', () => close('SIGTERM'));
}

if (require.main === module) main().catch(error => {
  console.error(JSON.stringify({level: 'error', message: 'follow_start_failed', detail: error.message}));
  process.exitCode = 1;
});

module.exports = {buildRuntime, startServer};
