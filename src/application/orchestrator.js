const {formatFollowCompleted, formatFollowFailure, formatFollowRunStarted} = require('./notifications');

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

function detail(error) {
  return error?.detail || error?.code || error?.message || String(error);
}

function createOrchestrator({repository, scanner, runner, checker, justwatch, notify, logger,
  now = () => new Date(), siteScanIntervalHours, embyCheckIntervalMinutes, justWatchIntervalHours}) {
  const busyRoots = new Map();

  async function lockRoot(rootWorkflowId, operation) {
    if (busyRoots.has(rootWorkflowId)) return 'busy';
    busyRoots.set(rootWorkflowId, null);
    try { return await operation(); }
    finally { busyRoots.delete(rootWorkflowId); }
  }

  async function exclusive(rootWorkflowId, allowedStates, activity, operation) {
    return lockRoot(rootWorkflowId, async () => {
      let root;
      try {
        root = await repository.getRoot(rootWorkflowId);
        if (!root || !root.followEnabled || !allowedStates.includes(root.status)) return 'skipped';
        busyRoots.set(rootWorkflowId, activity);
        return await operation(root);
      } catch (error) {
        const phase = error.phase || 'unexpected';
        const errorDetail = detail(error);
        logger.error('follow_operation_failed', {rootWorkflowId, phase, detail: errorDetail});
        if (root) {
          await repository.markError(rootWorkflowId, {
            phase, detail: errorDetail, context: error.context, at: now()
          });
          try { await notify(formatFollowFailure({root, phase, detail: errorDetail,
            context: error.context, diagnostic: error.context?.diagnostic})); }
          catch (notificationError) {
            logger.error('follow_notification_failed', {rootWorkflowId, detail: detail(notificationError)});
          }
        }
        return 'error';
      }
    });
  }

  return {
    isBusy(rootWorkflowId) { return busyRoots.has(rootWorkflowId); },
    activity(rootWorkflowId) { return busyRoots.get(rootWorkflowId) || null; },
    async checkSites(rootWorkflowId, {dueAt} = {}) {
      return exclusive(rootWorkflowId, ['active'], 'sites', async root => {
        if (dueAt && (!root.nextSiteCheckAt || root.nextSiteCheckAt > dueAt)) return 'skipped';
        const checkedAt = now();
        const groups = await scanner.scanSources(root);
        busyRoots.set(rootWorkflowId, null);
        if (!groups) {
          await repository.scheduleNextSiteCheck(rootWorkflowId, {checkedAt,
            nextCheckAt: new Date(checkedAt.getTime() + siteScanIntervalHours * HOUR)});
          return 'waiting';
        }
        const baseline = await checker.captureCoverage(root);
        const result = await runner.runWorkflow({rootWorkflowId, groups});
        let run;
        try { run = await repository.appendRun({rootWorkflowId, ...result}); }
        catch (error) { throw Object.assign(error, {phase: 'record', detail: detail(error)}); }
        await repository.markWaitingEmby(rootWorkflowId, {baseline, checkedAt,
          nextCheckAt: new Date(new Date(run.startedAt).getTime() + embyCheckIntervalMinutes * MINUTE)});
        await notify(formatFollowRunStarted({root, run, packages: groups}));
        return 'started';
      });
    },

    async checkEmby(rootWorkflowId) {
      return exclusive(rootWorkflowId, ['waiting_emby'], 'emby', async root => {
        const checkedAt = now();
        let result;
        try { result = await checker.checkEmby(root); }
        catch (error) { throw Object.assign(error, {phase: 'follow', detail: detail(error)}); }
        if (result.state === 'waiting') {
          await repository.markEmbyWaiting(rootWorkflowId, {coverage: result.coverage, checkedAt,
            nextCheckAt: new Date(checkedAt.getTime() + embyCheckIntervalMinutes * MINUTE)});
          return 'waiting';
        }
        if (result.state === 'active') {
          await repository.markActive(rootWorkflowId, {coverage: result.coverage || {}, checkedAt,
            nextCheckAt: checkedAt});
          return 'active';
        }
        await repository.complete(rootWorkflowId, {coverage: result.coverage,
          totalEpisodes: result.totalEpisodes, at: checkedAt});
        await notify(formatFollowCompleted({root, expectedEpisodes: result.totalEpisodes,
          qualities: root.registration.selectedQualities}));
        return 'completed';
      });
    },

    setExpectedRunEpisodes(rootWorkflowId, runWorkflowId, episodes) {
      return lockRoot(rootWorkflowId, () => repository.setExpectedRunEpisodes(rootWorkflowId, runWorkflowId, episodes));
    },

    async updateCalendar(rootWorkflowId) {
      return lockRoot(rootWorkflowId, async () => {
        const root = await repository.getRoot(rootWorkflowId);
        if (!root || !root.followEnabled || !['active', 'waiting_emby'].includes(root.status)) return 'skipped';
        const checkedAt = now();
        const nextCheckAt = new Date(checkedAt.getTime() + justWatchIntervalHours * HOUR);
        try {
          const schedule = await justwatch.getEpisodeSchedule({title: root.registration.title,
            tmdbId: root.tmdbId, seasonNumber: root.seasonNumber});
          await repository.updateEpisodeSchedule(rootWorkflowId, {schedule, checkedAt, nextCheckAt});
          return 'updated';
        } catch (error) {
          await repository.updateEpisodeSchedule(rootWorkflowId, {checkedAt, nextCheckAt,
            error: {detail: detail(error), at: checkedAt.toISOString()}});
          logger.warn('follow_calendar_failed', {rootWorkflowId, detail: detail(error)});
          return 'error';
        }
      });
    },

    async resume(rootWorkflowId, targetState) {
      if (!['active', 'waiting_emby'].includes(targetState)) throw new Error('invalid_resume_state');
      return lockRoot(rootWorkflowId, async () => {
        const root = await repository.getRoot(rootWorkflowId);
        if (!root || !root.followEnabled || root.status !== 'error') return 'skipped';
        await repository.resume(rootWorkflowId, targetState);
        return targetState;
      });
    }
  };
}

module.exports = {createOrchestrator};
