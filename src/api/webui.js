const express = require('express');
const {isWorkflowId} = require('../domain/workflow-packages');
const {DEFAULT_SITE_WAIT_DAYS, isSiteWaitDays} = require('../domain/site-wait');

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
function episodesFromLinks(links, seasonNumber) {
  const episodes = [];
  for (const link of Array.isArray(links) ? links : []) {
    let fileName;
    try { fileName = decodeURIComponent(new URL(link).pathname.split('/').pop()); }
    catch { continue; }
    let standard = false;
    for (const match of fileName.matchAll(/S(\d{1,3})((?:E\d{1,3})+)/ig)) {
      if (Number(match[1]) !== seasonNumber) continue;
      standard = true;
      for (const episode of match[2].matchAll(/E(\d{1,3})/ig)) episodes.push(Number(episode[1]));
    }
    if (!standard) {
      const obfuscated = fileName.match(new RegExp(`S0*${seasonNumber}3(\\d{1,3})(?!\\d)`, 'i'));
      if (obfuscated) episodes.push(Number(obfuscated[1]));
    }
  }
  return [...new Set(episodes)].sort((left, right) => left - right);
}

function dto(root, runs) {
  const registration = root.registration || {};
  return {rootWorkflowId: root.rootWorkflowId, title: registration.title || '', tmdbId: root.tmdbId,
    seasonNumber: root.seasonNumber, followEnabled: root.followEnabled, status: root.status,
    nextSiteCheckAt: iso(root.nextSiteCheckAt), nextEmbyCheckAt: iso(root.nextEmbyCheckAt),
    siteWaitDays: root.siteWaitDays ?? DEFAULT_SITE_WAIT_DAYS,
    embyCoverage: root.embyCoverage || {}, lastError: root.lastError || null,
    episodeSchedule: (root.episodeSchedule || []).map(calendarEpisode),
    expectedEpisodeCount: root.expectedEpisodeCount || root.tmdbEpisodeCount || null,
    lastCalendarCheckAt: iso(root.lastJwCheckAt),
    sources: (registration.versions || []).map(version => ({quality: version.quality,
      videoCodec: version.videoCodec || null, siteId: version.siteId, articleUrl: version.articleUrl,
      landingUrl: version.deliveryPath?.lastUnlockedUrl || version.landingUrl})),
    runs: runs.map(run => ({runNumber: run.runNumber, workflowId: run.workflowId,
      rarCount: Array.isArray(run.rarLinks) ? run.rarLinks.length : 0,
      episodes: episodesFromLinks(run.rarLinks, root.seasonNumber), startedAt: iso(run.startedAt)}))};
}

function createWebuiRouter({repository, orchestrator, logger}) {
  const router = express.Router();
  router.use(express.json({limit: '32kb'}));
  router.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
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
      res.json(await Promise.all(roots.map(async root => dto(root, await repository.listRuns(root.rootWorkflowId))))); }
    catch (error) { next(error); }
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
  return router;
}

module.exports = {createWebuiRouter, followDto: dto};
