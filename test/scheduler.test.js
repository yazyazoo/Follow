const assert = require('node:assert/strict');
const test = require('node:test');

const {createScheduler} = require('../src/scheduler');

test('does not overlap ticks and always clears the running flag', async () => {
  let release;
  const calls = [];
  const scheduler = createScheduler({repository: {
    async listDueSites() { return [{rootWorkflowId: 'site'}]; },
    async listDueEmby() { return [{rootWorkflowId: 'emby'}]; },
    async listCalendarDue() { return [{rootWorkflowId: 'calendar'}]; }
  }, orchestrator: {
    async checkSites(id) { calls.push(id); if (calls.length === 1) {
      await new Promise(resolve => { release = resolve; });
    } },
    async checkEmby(id) { calls.push(id); }, async updateCalendar(id) { calls.push(id); }
  }, cron: '*/5 * * * *', timezone: 'Europe/Rome', logger: {error() {}}, schedule() { return {stop() {}}; }});
  const first = scheduler.tick();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(await scheduler.tick(), 'busy');
  release();
  await first;
  assert.equal(await scheduler.tick(), 'completed');
  assert.deepEqual(calls.slice(0, 3), ['site', 'emby', 'calendar']);
});
