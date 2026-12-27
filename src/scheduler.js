const cronModule = require('node-cron');

function createScheduler({repository, orchestrator, cron, timezone, logger, schedule = cronModule.schedule}) {
  let running = false;
  let task = null;
  async function tick(at = new Date()) {
    if (running) return 'busy';
    running = true;
    try {
      const siteRoots = await repository.listDueSites(at);
      const embyRoots = await repository.listDueEmby(at);
      const calendarRoots = await repository.listCalendarDue(at);
      for (const root of siteRoots) await orchestrator.checkSites(root.rootWorkflowId, {dueAt: at});
      for (const root of embyRoots) await orchestrator.checkEmby(root.rootWorkflowId);
      for (const root of calendarRoots) await orchestrator.updateCalendar(root.rootWorkflowId);
      return 'completed';
    } catch (error) {
      logger.error('follow_tick_failed', {detail: error?.message || String(error)});
      return 'error';
    } finally {
      running = false;
    }
  }
  return {
    start() {
      if (!task) task = schedule(cron, tick, {timezone});
      return task;
    },
    stop() { task?.stop(); task = null; },
    tick
  };
}

module.exports = {createScheduler};
