const express = require('express');
const {isWorkflowId} = require('../domain/workflow-packages');
const {DEFAULT_SITE_WAIT_DAYS, isSiteWaitDays} = require('../domain/site-wait');
const {FollowImportError} = require('../import-tcs-follow');

const italyDay = new Intl.DateTimeFormat('sv-SE', {timeZone: 'Europe/Rome',
  year: 'numeric', month: '2-digit', day: '2-digit'});

function calendarDay(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}(?:$|T)/.test(value)) return null;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  if (value.length === 10) return date.toISOString().slice(0, 10) === value ? value : null;
  return italyDay.format(date);
}

function firstCalendarDay(items, field) {
  if (!Array.isArray(items)) return null;
  return items.map(item => calendarDay(item?.[field])).filter(Boolean).sort()[0] || null;
}

function calendarEpisode(episode) {
  return {...episode, date: calendarDay(episode.date)
    || firstCalendarDay(episode.offers, 'availableFromTime')
    || firstCalendarDay(episode.upcomingReleases, 'releaseDate')};
}

function iso(value) { return value ? new Date(value).toISOString() : null; }
function episodesFromLinks(links, seasonNumber, titanPack) {
  const episodes = [];
  for (const link of Array.isArray(links) ? links : []) {
    let fileName;
    try { fileName = decodeURIComponent(new URL(link).pathname.split('/').pop()); }
    catch { continue; }
    let standard = false;
    for (const match of fileName.matchAll(/S(\d{1,3})((?:E\d{1,3}(?!\d))+)(?:[-–—]E?(\d{1,3})(?![a-z\d]))?/ig)) {
      if (Number(match[1]) !== seasonNumber) continue;
      standard = true;
      const listed = [...match[2].matchAll(/E(\d{1,3})/ig)].map(episode => Number(episode[1]));
      episodes.push(...listed);
      // TitanHD uses a compact pair as the bounds of a pack, for example S06E01E04.
      const bounds = match[3] ? [listed.at(-1), Number(match[3])]
        : titanPack && listed.length === 2 ? listed : null;
      if (bounds) for (let number = bounds[0] + 1; number <= bounds[1]; number++) episodes.push(number);
    }
    if (!standard) {
      const obfuscated = fileName.match(new RegExp(`S0*${seasonNumber}3(\\d{1,3})(?!\\d)`, 'i'));
      if (obfuscated) episodes.push(Number(obfuscated[1]));
    }
  }
  return episodes;
}

function statusDto(root, activity = null) {
  let displayStatus = root.status;
  if (!root.followEnabled) displayStatus = 'disabled';
  else if (root.status === 'active' && activity === 'sites') displayStatus = 'scanning_sites';
  else if (root.status === 'waiting_emby' && activity === 'emby') displayStatus = 'checking_emby';
  else if (root.status === 'active' && root.nextSiteCheckAt && new Date(root.siteWaitUntil) > new Date()) {
    displayStatus = 'site_timeout';
  }
  return {rootWorkflowId: root.rootWorkflowId, followEnabled: root.followEnabled, status: root.status,
    displayStatus, siteWaitUntil: iso(root.siteWaitUntil), siteCheckFromAt: iso(root.siteCheckFromAt),
    nextSiteCheckAt: iso(root.nextSiteCheckAt),
    nextEmbyCheckAt: iso(root.nextEmbyCheckAt)};
}

function dto(root, runs, activity) {
  const registration = root.registration || {};
  const versions = registration.versions || [];
  const titanPack = versions.length > 0 && versions.every(version => version.siteId === 'titanhd');
  return {...statusDto(root, activity), title: registration.title || '', tmdbId: root.tmdbId,
    seasonNumber: root.seasonNumber,
    expectedRunEpisodes: root.expectedRunEpisodes ?? null,
    siteWaitDays: root.siteWaitDays ?? DEFAULT_SITE_WAIT_DAYS,
    embyCoverage: root.embyCoverage || {}, lastError: root.lastError || null,
    episodeSchedule: (root.episodeSchedule || []).map(calendarEpisode),
    expectedEpisodeCount: root.expectedEpisodeCount || root.tmdbEpisodeCount || null,
    lastCalendarCheckAt: iso(root.lastJwCheckAt),
    sources: versions.map(version => ({quality: version.quality,
      videoCodec: version.videoCodec || null, siteId: version.siteId, articleUrl: version.articleUrl,
      landingUrl: version.deliveryPath?.lastUnlockedUrl || version.landingUrl})),
    runs: runs.map(run => {
      const episodes = episodesFromLinks(run.rarLinks, root.seasonNumber, titanPack);
      if (run.runNumber === 1 && Array.isArray(registration.submittedEpisodes)) {
        episodes.push(...registration.submittedEpisodes.filter(number => Number.isSafeInteger(number) && number >= 0));
      }
      return {runNumber: run.runNumber, workflowId: run.workflowId,
        rarCount: Array.isArray(run.rarLinks) ? run.rarLinks.length : 0,
        episodes: [...new Set(episodes)].sort((a, b) => a - b), startedAt: iso(run.startedAt)};
    })};
}

function createWebuiRouter({repository, orchestrator, checker, logger, importLegacy, scraperTests}) {
  const router = express.Router();
  router.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  router.post('/imports/legacy-follows', (req, res, next) => {
    if (mutationAllowed(req, res)) next();
  }, express.json({limit: '16mb'}), async (req, res, next) => {
    if (!req.body || Object.keys(req.body).length !== 1 || !Array.isArray(req.body.rows)) {
      return res.status(400).json({error: 'invalid_request'});
    }
    try {
      res.status(201).json(await importLegacy(req.body.rows));
    } catch (error) {
      if (!(error instanceof FollowImportError) || error.code === 'follow_import_verification_failed') return next(error);
      return res.status(error.code === 'follow_import_target_not_empty' ? 409 : 400).json({error: error.code});
    }
  });
  router.use(express.json({limit: '32kb'}));
  router.get('/scraper-tests', (req, res) => res.json(scraperTests?.status() ?? {
    configured: false, geminiConfigured: false, running: false, results: []
  }));
  router.post('/scraper-tests', (req, res) => {
    if (!mutationAllowed(req, res)) return;
    const status = scraperTests?.start() ?? 'unconfigured';
    if (status === 'busy') return res.status(409).json({error: 'scraper_test_busy'});
    if (status === 'unconfigured') return res.status(503).json({error: 'scraper_tests_unconfigured'});
    return res.status(202).json(scraperTests.status());
  });
  router.post('/scraper-tests/:siteId/gemini', async (req, res, next) => {
    if (!mutationAllowed(req, res)) return;
    try {
      const result = await scraperTests?.propose(req.params.siteId) ?? {status: 'unconfigured'};
      if (result.status === 'ok') return res.json({suggestion: result.suggestion});
      const status = {unconfigured: 503, busy: 409, no_parser_evidence: 422, upstream_error: 502}[result.status];
      return res.status(status).json({error: result.status});
    } catch (error) { return next(error); }
  });
  router.get('/logs', (req, res) => res.json({level: logger.level(), entries: logger.list()}));
  router.get('/log-level', (req, res) => res.json({level: logger.level()}));
  router.patch('/log-level', (req, res) => {
    if (!mutationAllowed(req, res)) return;
    if (Object.keys(req.body || {}).length !== 1 || !['error', 'warn', 'info', 'debug'].includes(req.body.level)) {
      return res.status(400).json({error: 'invalid_log_level'});
    }
    res.json({level: logger.setLevel(req.body.level)});
  });
  router.get('/follows', async (req, res, next) => {
    try { const roots = await repository.listRoots();
      res.json(await Promise.all(roots.map(async root => dto(root, await repository.listRuns(root.rootWorkflowId),
        orchestrator.activity?.(root.rootWorkflowId))))); }
    catch (error) { next(error); }
  });
  router.get('/follows/statuses', async (req, res, next) => {
    try {
      const roots = await repository.listRoots();
      return res.json(roots.map(root => statusDto(root, orchestrator.activity?.(root.rootWorkflowId))));
    } catch (error) { return next(error); }
  });
  router.get('/follows/:rootWorkflowId/emby-coverage', async (req, res, next) => {
    const {rootWorkflowId} = req.params;
    if (!isWorkflowId(rootWorkflowId)) return res.status(404).json({error: 'follow_not_found'});
    try {
      const root = await repository.getRoot(rootWorkflowId);
      if (!root) return res.status(404).json({error: 'follow_not_found'});
      return res.json(await checker.captureCoverage(root));
    } catch (error) {
      if (['emby_unavailable', 'emby_invalid_response'].includes(error.code)) {
        return res.status(502).json({error: 'emby_unavailable'});
      }
      return next(error);
    }
  });
  function mutationAllowed(req, res) {
    if (req.get('x-requested-with') === 'XMLHttpRequest') return true;
    res.status(403).json({error: 'follow_request_forbidden'});
    return false;
  }
  function mutation(req, res, next) {
    if (!mutationAllowed(req, res)) return;
    if (!isWorkflowId(req.params.rootWorkflowId)) return res.status(404).json({error: 'follow_not_found'});
    if (orchestrator.isBusy?.(req.params.rootWorkflowId)) return res.status(409).json({error: 'follow_busy'});
    next();
  }
  router.patch('/follows/:rootWorkflowId', mutation, async (req, res, next) => {
    try {
      if (!req.body || Object.keys(req.body).length !== 1 || typeof req.body.follow_enabled !== 'boolean') {
        return res.status(400).json({error: 'invalid_request'});
      }
      const root = await repository.setEnabled(req.params.rootWorkflowId, req.body.follow_enabled);
      if (!root) return res.status(404).json({error: 'follow_not_found'});
      res.json({rootWorkflowId: root.rootWorkflowId, followEnabled: root.followEnabled});
    } catch (error) { next(error); }
  });
  router.patch('/follows/:rootWorkflowId/site-wait', mutation, async (req, res, next) => {
    try {
      const days = req.body?.days;
      if (Object.keys(req.body || {}).length !== 1 || !isSiteWaitDays(days)) {
        return res.status(400).json({error: 'invalid_site_wait_days'});
      }
      const root = await repository.setSiteWaitDays(req.params.rootWorkflowId, days);
      if (!root) return res.status(404).json({error: 'follow_not_found'});
      res.json({siteWaitDays: root.siteWaitDays});
    } catch (error) { next(error); }
  });
  router.patch('/follows/:rootWorkflowId/site-check-from', mutation, async (req, res, next) => {
    const at = req.body?.at;
    const validDate = typeof at === 'string' && Number.isFinite(Date.parse(at)) && new Date(at).toISOString() === at;
    if (Object.keys(req.body || {}).length !== 1 || (at !== null && !validDate)) {
      return res.status(400).json({error: 'invalid_site_check_from'});
    }
    try {
      const root = await repository.setSiteCheckFrom(req.params.rootWorkflowId, at);
      if (!root) return res.status(404).json({error: 'follow_not_found'});
      return res.json({siteCheckFromAt: iso(root.siteCheckFromAt)});
    } catch (error) { return next(error); }
  });
  router.patch('/follows/:rootWorkflowId/runs/:workflowId/expected-episodes', mutation, async (req, res, next) => {
    const {rootWorkflowId, workflowId} = req.params;
    if (!isWorkflowId(workflowId)) return res.status(404).json({error: 'follow_run_not_found'});
    const episodes = req.body?.episodes;
    if (Object.keys(req.body || {}).length !== 1 || !Array.isArray(episodes) || !episodes.length
      || episodes.some(episode => !Number.isSafeInteger(episode) || episode < 0)) {
      return res.status(400).json({error: 'invalid_expected_episodes'});
    }
    try {
      const root = await orchestrator.setExpectedRunEpisodes(rootWorkflowId, workflowId, episodes);
      if (root === 'busy') return res.status(409).json({error: 'follow_busy'});
      return res.json({rootWorkflowId, workflowId, expectedRunEpisodes: root.expectedRunEpisodes});
    } catch (error) {
      if (error.code === 'follow_not_found') return res.status(404).json({error: error.code});
      if (['follow_not_waiting_emby', 'follow_run_not_current'].includes(error.code)) {
        return res.status(409).json({error: error.code});
      }
      return next(error);
    }
  });
  router.delete('/follows/:rootWorkflowId', mutation, async (req, res, next) => {
    try {
      if (!await repository.purge(req.params.rootWorkflowId)) {
        return res.status(404).json({error: 'follow_not_found'});
      }
      res.status(204).end();
    } catch (error) { next(error); }
  });
  for (const [path, method] of Object.entries({
    'check-sites': 'checkSites', 'check-emby': 'checkEmby', 'update-calendar': 'updateCalendar'
  })) router.post(`/follows/:rootWorkflowId/${path}`, mutation, async (req, res, next) => {
    try {
      const result = await orchestrator[method](req.params.rootWorkflowId);
      if (result === 'busy') return res.status(409).json({error: 'follow_busy'});
      res.json({result});
    } catch (error) { next(error); }
  });
  router.post('/follows/:rootWorkflowId/resume', mutation, async (req, res, next) => {
    try {
      const state = req.body?.state;
      if (!['active', 'waiting_emby'].includes(state)) return res.status(400).json({error: 'invalid_request'});
      const result = await orchestrator.resume(req.params.rootWorkflowId, state);
      if (result === 'busy') return res.status(409).json({error: 'follow_busy'});
      res.json({result});
    } catch (error) { next(error); }
  });
  router.use((error, req, res, next) => {
    if (error?.type === 'entity.too.large') return res.status(413).json({error: 'payload_too_large'});
    if (error instanceof SyntaxError && error.status === 400) return res.status(400).json({error: 'invalid_request'});
    return next(error);
  });
  return router;
}

module.exports = {createWebuiRouter, followDto: dto};
