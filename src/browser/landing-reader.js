const timers = require('node:timers/promises');
const {loadCredentials, siteAccount} = require('./credentials');
const {createSessionManager, ReaderFailure, browserNetworkCode, isBrowserProfileInUse,
  isTemporaryBrowserError, checkResponse} = require('./session-manager');
const {hasChallenge, isArchiveUrl, readLinks} = require('../sites/adapter');
const {isAllowedUrl, navigationOrigins} = require('../domain/delivery-origins');

function publicUrl(value) {
  try {
    const url = new URL(value);
    if (/^https?:$/.test(url.protocol) && !url.username && !url.password && !isArchiveUrl(url)) return url;
  } catch {}
  throw new ReaderFailure('invalid_landing');
}

function failureOutcome(error) {
  const code = error instanceof ReaderFailure ? error.code
    : isBrowserProfileInUse(error) ? 'browser_profile_in_use'
      : (isTemporaryBrowserError(error) ? 'landing_temporarily_unavailable' : 'landing_unavailable');
  return {status: 'manual_action_required', code};
}

function retryable(code) {
  return code === 'browser_profile_in_use' || code === 'browser_profile_release_timeout'
    || code === 'landing_temporarily_unavailable' || code === 'article_read_timeout'
    || code === 'article_links_not_visible' || code === 'collector_no_archives'
    || /^landing_http_/.test(code);
}

const MAX_BROWSER_OUTPUT_LINES = 20;
const MAX_BROWSER_OUTPUT_LENGTH = 600;

function cleanBrowserOutput(line) {
  const secret = /\b(?:password|passwd|token|secret|cookie|authorization|credential|api[-_]?key|signature)\b["']?\s*[:=]|\b(?:Bearer|Basic)\s+[A-Za-z0-9+/_=-]{6,}/i;
  if (secret.test(line)) return '[REDACTED]';
  return line.replace(/https?:\/\/[^\s"'<>]+/gi, '[URL]')
    .replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, MAX_BROWSER_OUTPUT_LENGTH);
}

function braveLaunchLog(message) {
  // Playwright may repeat these records in the call log and add the exit there.
  const lines = String(message || '').replace(/\x1b\[[\d;]*m/g, '').split(/\r?\n/);
  const browserPid = /<launched> pid=(\d+)\b/.exec(message)?.[1]
    || /\[pid=(\d+)\]/.exec(message)?.[1];
  if (!browserPid) return null;

  const prefix = `[pid=${browserPid}]`;
  const records = new Set(lines.map(line => line.trim().replace(/^-\s+/, ''))
    .filter(line => line.startsWith(prefix)).map(line => line.slice(prefix.length)));
  const output = [];
  let exit;
  for (const record of records) {
    const stream = /^\[(err|out)\] (.+)$/.exec(record);
    if (stream) output.push({stream: stream[1] === 'err' ? 'stderr' : 'stdout',
      message: cleanBrowserOutput(stream[2])});
    exit = /^\s*<process did exit: exitCode=(null|-?\d+), signal=(null|SIG[A-Z0-9]+)>$/.exec(record) || exit;
  }
  if (!exit && !output.length) return null;
  return {
    browserPid: Number(browserPid),
    ...(exit && {exitCode: exit[1] === 'null' ? null : Number(exit[1]),
      signal: exit[2] === 'null' ? null : exit[2]}),
    output: output.slice(-MAX_BROWSER_OUTPUT_LINES)
  };
}

function diagnostic(error) {
  if (!error) return undefined;
  const raw = String(error.message || error).split(/\b(?:Browser logs|Call log):/i, 1)[0]
    .replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 512);
  const result = {stage: error.followStage || 'validation', name: error.name || 'Error',
    message: raw || 'Errore senza dettaglio'};
  if (Number.isInteger(error.httpStatus)) result.httpStatus = error.httpStatus;
  if (isBrowserProfileInUse(error)) result.code = 'PROFILE_IN_USE';
  return result;
}

async function withReadTimeout(operation, timeoutMs, code, message = code) {
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => {
      const error = new ReaderFailure(code);
      error.message = message;
      reject(error);
    }, timeoutMs);
  });
  try {
    return await Promise.race([operation(), deadline]);
  } finally {
    clearTimeout(timer);
  }
}

function createLandingReader(options) {
  const withSession = options.sessionManager || createSessionManager(options);
  const sites = options.sites;
  const accounts = options.accounts || loadCredentials(options.credentialsFile);
  const {attempts, attemptTimeoutMs, loginTimeoutMs = attemptTimeoutMs, http502RetryDelayMs, logger} = options;

  function prepare(input, probing) {
    const adapter = sites.get(input.siteId);
    const account = adapter && siteAccount(accounts, adapter, probing);
    if (!account) throw new ReaderFailure('site_unavailable');
    const deliveryType = input.deliveryPath?.type;
    if ((!probing || deliveryType !== undefined) && !['direct', 'lficrypt', 'controlc'].includes(deliveryType)) {
      throw new ReaderFailure('invalid_delivery_type');
    }
    if ((!probing || deliveryType === 'direct')
      && (typeof input.sourceVariantKey !== 'string' || !input.sourceVariantKey.trim())) {
      throw new ReaderFailure('invalid_selection');
    }
    if (!probing && !['1080p', '2160p'].includes(input.quality)) throw new ReaderFailure('invalid_selection');
    const article = publicUrl(input.articleUrl || input.deliveryPath?.lastUnlockedUrl);
    const target = publicUrl(input.deliveryPath?.lastUnlockedUrl);
    const allowedOrigins = navigationOrigins(deliveryType, account.origins);
    if (!account.origins.includes(article.origin)
      || (deliveryType === 'direct' && article.href !== target.href)
      || !isAllowedUrl(target.href, allowedOrigins)) throw new ReaderFailure('invalid_landing');
    return {account, adapter, siteId: input.siteId, article, target, deliveryType, allowedOrigins,
      selection: {sourceVariantKey: input.sourceVariantKey, quality: input.quality}};
  }

  async function read(request, attempt) {
    let stage = 'launch';
    const startedAt = performance.now();
    let reportedError;
    function reportFailure(error) {
      reportedError = error;
      if (error && typeof error === 'object' && !error.followStage) error.followStage = stage;
      const cause = error?.cause ?? error;
      const pid = /<launched> pid=(\d+)\b/.exec(cause?.message)?.[1];
      logger.debug('landing_phase_failed', {
        siteId: request.siteId, attempt, workerPid: process.pid, stage: error?.followStage || stage,
        elapsedMs: Math.round(performance.now() - startedAt),
        code: failureOutcome(error).code, errorName: cause?.name, httpStatus: error?.httpStatus,
        networkCode: browserNetworkCode(cause), browserPid: pid ? Number(pid) : undefined
      });
      if ((error?.followStage || stage) === 'launch') {
        const details = braveLaunchLog(cause?.message);
        if (details) logger.warn('brave_launch_failed', {siteId: request.siteId, attempt,
          workerPid: process.pid, ...details});
      }
    }
    try {
      return await withSession(request.siteId, request.account.login.identifier, async page => {
        stage = 'navigation_setup';
        const guard = async route => {
          const browserRequest = route.request();
          if (browserRequest.isNavigationRequest() && browserRequest.frame() === page.mainFrame()
            && !isAllowedUrl(browserRequest.url(), request.allowedOrigins)) return route.abort();
          return route.continue();
        };
        await page.route('**/*', guard);
        try {
          async function navigate(url, navigationStage) {
            stage = navigationStage;
            const response = await page.goto(url.href, {waitUntil: 'domcontentloaded'});
            if (page.url() !== url.href) throw new ReaderFailure('landing_redirected');
            if (await page.evaluate(hasChallenge, true)) throw new ReaderFailure('landing_challenge');
            checkResponse(response);
          }
          stage = 'login';
          await withReadTimeout(() => request.adapter.login(page, request.account, request.article.origin, false, loginTimeoutMs),
            loginTimeoutMs, 'landing_temporarily_unavailable', 'Timeout del login dopo ' + loginTimeoutMs + ' ms.');
          return await withReadTimeout(async () => {
            await navigate(request.article, 'article_navigation');
            stage = 'article_parsing';
            const root = await request.adapter.readArticle(page, request.selection);
            if (request.deliveryType === 'direct' || request.deliveryType === undefined) {
              const found = request.adapter.readLinks
                ? await request.adapter.readLinks(page, root, request.selection)
                : await readLinks(root, request.adapter.lockSelector);
              if (page.url() !== request.article.href) throw new ReaderFailure('landing_redirected');
              if (!found.length) throw new ReaderFailure('article_links_not_visible');
              return {links: found};
            }
            stage = 'collector_lookup';
            const current = await request.adapter.readCollectorUrl(page, request.selection, request.deliveryType);
            if (!current) throw new ReaderFailure('collector_not_found');
            const collector = publicUrl(current);
            if (!isAllowedUrl(collector.href, request.allowedOrigins)) throw new ReaderFailure('invalid_landing');
            await navigate(collector, 'landing_navigation');
            stage = 'landing_parsing';
            const found = await readLinks(page.locator('body'));
            if (!found.length) throw new ReaderFailure('collector_no_archives');
            return {links: found, landingUrl: collector.href, landingChanged: collector.href !== request.target.href};
          }, attemptTimeoutMs, 'article_read_timeout');
        } catch (error) {
          reportFailure(error);
          throw error;
        } finally {
          await page.unroute('**/*', guard);
        }
      }, attempt);
    } catch (error) {
      if (error !== reportedError) reportFailure(error);
      throw error;
    }
  }

  return {
    async readLanding(input) {
      let lastError;
      let attemptsMade = 0;
      for (let attempt = 1; attempt <= attempts; attempt++) {
        attemptsMade = attempt;
        try {
          const result = await read(prepare(input, false), attempt);
          logger.info('landing_read', {siteId: input.siteId, attempt, links: result.links.length});
          return result;
        } catch (error) {
          lastError = error;
          const outcome = failureOutcome(error);
          logger.warn('landing_attempt_failed', {
            siteId: input.siteId, attempt, code: outcome.code, stage: error.followStage || 'validation',
            httpStatus: error.httpStatus
          });
          if (!retryable(outcome.code)) break;
          if (error.httpStatus === 502 && attempt < attempts) {
            logger.info('landing_retry_wait', {siteId: input.siteId, attempt, httpStatus: 502,
              delayMs: http502RetryDelayMs});
            await timers.setTimeout(http502RetryDelayMs);
          }
        }
      }
      const outcome = failureOutcome(lastError);
      logger.error('landing_read_failed', {
        siteId: input.siteId,
        attempts: attemptsMade,
        code: outcome.code,
        stage: lastError?.followStage || 'validation',
        httpStatus: lastError?.httpStatus
      });
      return {...outcome, attempts: attemptsMade, diagnostic: diagnostic(lastError)};
    },
    async probe(siteId, lastUnlockedUrl, deliveryType, sourceVariantKey) {
      try {
        const request = prepare({siteId, sourceVariantKey,
          deliveryPath: {type: deliveryType, lastUnlockedUrl}}, true);
        await read(request);
        await read(request);
        return {compatible: true};
      } catch (error) {
        return {compatible: false, code: failureOutcome(error).code};
      }
    }
  };
}

module.exports = {createLandingReader};
