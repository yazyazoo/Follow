const assert = require('node:assert/strict');
const test = require('node:test');

const {createScheduler} = require('../src/scheduler');

function fixture({checkSites} = {}) {
  const calls = [];
  const tasks = [];
  const scheduler = createScheduler({
    repository: {
      async listDueSites() { calls.push('due-sites'); return [{rootWorkflowId: 'site'}]; },
      async listDueEmby() { calls.push('due-emby'); return [{rootWorkflowId: 'emby'}]; },
      async listCalendarDue() { calls.push('due-calendar'); return [{rootWorkflowId: 'calendar'}]; }
    },
    orchestrator: {
      async checkSites(id) { calls.push(id); await checkSites?.(); },
      async checkEmby(id) { calls.push(id); },
      async updateCalendar(id) { calls.push(id); }
    },
    cron: '*/5 * * * *', timezone: 'Europe/Rome', logger: {error() {}},
    schedule(cron, tick) {
      const task = {cron, tick, stop() { calls.push('stop:' + cron); }};
      tasks.push(task);
      return task;
    }
  });
  return {scheduler, tasks, calls};
}

test('runs due Emby checks with site and calendar automation disabled', async () => {
  const {scheduler, tasks, calls} = fixture();
  scheduler.start({automationEnabled: false});
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].cron, '* * * * *');
  assert.equal(await tasks[0].tick(), 'completed');
  assert.deepEqual(calls, ['due-emby', 'emby']);
  scheduler.stop();
  assert.equal(calls.at(-1), 'stop:* * * * *');
});

test('Emby runs while a site check is in progress and automation ticks do not overlap', async () => {
  let release;
  const {scheduler, tasks, calls} = fixture({checkSites: () => new Promise(resolve => { release = resolve; })});
  scheduler.start({automationEnabled: true});
  const emby = tasks.find(task => task.cron === '* * * * *');
  const automation = tasks.find(task => task.cron === '*/5 * * * *');
  const first = automation.tick();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(await automation.tick(), 'busy');
  try {
    assert.equal(await emby.tick(), 'completed');
    assert.deepEqual(calls, ['due-sites', 'due-calendar', 'site', 'due-emby', 'emby']);
  } finally { release(); }
  assert.equal(await first, 'completed');
  assert.equal(calls.at(-1), 'calendar');
  scheduler.stop();
  assert.deepEqual(calls.slice(-2), ['stop:* * * * *', 'stop:*/5 * * * *']);
});

test('stopping the scheduler waits for a tick already in progress', async () => {
  let release;
  let drained = false;
  const {scheduler, tasks, calls} = fixture({checkSites: () => new Promise(resolve => { release = resolve; })});
  scheduler.start({automationEnabled: true});
  const active = tasks.find(task => task.cron === '*/5 * * * *').tick();
  await new Promise(resolve => setImmediate(resolve));
  const finished = scheduler.stop().then(() => { drained = true; });
  try {
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(drained, false);
    assert.deepEqual(calls.slice(-2), ['stop:* * * * *', 'stop:*/5 * * * *']);
  } finally { release(); }
  await active;
  await finished;
  assert.equal(drained, true);
  assert.equal(calls.at(-1), 'calendar');
});
