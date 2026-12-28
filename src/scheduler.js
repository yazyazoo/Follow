const cronModule = require('node-cron');

// This tick checks database deadlines. The Emby interval itself is set by the orchestrator.
const EMBY_DUE_CRON = '* * * * *';

function exclusiveTick(operation, logger, failureMessage) {
  let pending;
  function tick() {
    if (pending) return Promise.resolve('busy');
    const at = new Date();
    pending = Promise.resolve().then(() => operation(at)).then(() => 'completed', error => {
      logger.error(failureMessage, {detail: error?.message || String(error)});
      return 'error';
    }).finally(() => { pending = null; });
    return pending;
  }
  return {tick, drain: () => pending};
}

function createScheduler({repository, orchestrator, cron, timezone, logger, schedule = cronModule.schedule}) {
  let automationTask = null;
  let embyTask = null;
  const tickAutomation = exclusiveTick(async at => {
    const siteRoots = await repository.listDueSites(at);
    const calendarRoots = await repository.listCalendarDue(at);
    for (const root of siteRoots) await orchestrator.checkSites(root.rootWorkflowId, {dueAt: at});
    for (const root of calendarRoots) await orchestrator.updateCalendar(root.rootWorkflowId);
  }, logger, 'follow_tick_failed');
  const tickEmby = exclusiveTick(async at => {
    const roots = await repository.listDueEmby(at);
    for (const root of roots) await orchestrator.checkEmby(root.rootWorkflowId);
  }, logger, 'follow_emby_tick_failed');

  return {
    start({automationEnabled}) {
      if (!embyTask) embyTask = schedule(EMBY_DUE_CRON, tickEmby.tick, {timezone});
      if (automationEnabled && !automationTask) automationTask = schedule(cron, tickAutomation.tick, {timezone});
    },
    stop() {
      embyTask?.stop();
      automationTask?.stop();
      embyTask = null;
      automationTask = null;
      return Promise.all([tickEmby.drain(), tickAutomation.drain()]);
    }
  };
}

module.exports = {createScheduler};
