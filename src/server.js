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
const {importTcsFollowRows} = require('./import-tcs-follow');

function buildRuntime(config = loadConfig()) {
  const output = config.logging.output === 'stderr' ? value => console.error(value) : value => console.log(value);
  const logger = createLogger({level: config.logging.level, output});
  const database = createDatabase({url: config.database.url});
  const repository = new FollowRepository({db: database,
    siteWaitDays: config.scheduler.siteWaitDays, embyCheckIntervalMinutes: config.scheduler.embyCheckIntervalMinutes});
  const reader = createLandingReader({sites: adapters, credentialsFile: config.sites.credentialsFile,
    attempts: config.browser.attempts, attemptTimeoutMs: config.browser.attemptTimeoutMs,
    executablePath: config.browser.executablePath, runtimeDir: config.browser.runtimeDir,
    profileDir: config.browser.profileDir, launchTimeoutMs: config.browser.launchTimeoutMs,
    actionTimeoutMs: config.browser.actionTimeoutMs,
    navigationTimeoutMs: config.browser.navigationTimeoutMs,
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
  const app = createApp({config, repository, orchestrator,
    notify: message => telegram.send(message), logger,
    importLegacy: rows => importTcsFollowRows({db: database, rows})});
  return {config, app, scheduler, database, logger};
}

async function startServer({config, app, scheduler, database, logger}) {
  if (!config.server.enabled) throw new Error('follow_disabled');
  let server;
  await new Promise((resolve, reject) => {
    server = app.listen(config.server.port, config.server.host, resolve);
    server.once?.('error', reject);
  });
  scheduler.start({automationEnabled: config.scheduler.enabled});
  logger.info('follow_started', {host: config.server.host, port: config.server.port});
  let closed = false;
  return {server, logger, async close() {
    if (closed) return;
    closed = true;
    scheduler.stop();
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    await database.close();
    logger.info('follow_stopped');
  }};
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
