const assert = require('node:assert/strict');
const test = require('node:test');

const {createOrchestrator} = require('../src/application/orchestrator');

const now = new Date('2026-12-18T01:00:00.000Z');
const root = {rootWorkflowId: 'root-1', workflowId: 'root-1', followEnabled: true, status: 'active',
  tmdbId: 42, seasonNumber: 1, registration: {title: 'Show', selectedQualities: ['1080p']}};

function fixture(overrides = {}) {
  const events = [];
  const current = {...root, ...overrides.root};
  const repository = {
    async getRoot() { events.push('load'); return current; },
    async scheduleNextSiteCheck(id, input) { events.push(['next-site', id, input]); },
    async appendRun(input) { events.push(['append', input]); return {...input, startedAt: new Date(input.startedAt), runNumber: 2}; },
    async markWaitingEmby(id, input) { events.push(['waiting-emby', id, input]); },
    async markEmbyWaiting(id, input) { events.push(['still-waiting', id, input]); },
    async markActive(id, input) { events.push(['active', id, input]); },
    async complete(id, input) { events.push(['complete', id, input]); },
    async markError(id, input) { events.push(['error', id, input]); },
    async updateEpisodeSchedule(id, input) { events.push(['calendar', id, input]); },
    async resume(id, state) { events.push(['resume', id, state]); return {...current, status: state}; }
  };
  const orchestrator = createOrchestrator({repository,
    scanner: overrides.scanner || {async scanSources() { return null; }},
    runner: overrides.runner || {async runWorkflow() { throw new Error('unexpected runner'); }},
    checker: overrides.checker || {async captureCoverage() { return {episodes: [1]}; },
      async checkEmby() { return {state: 'waiting', coverage: {episodes: [1]}}; }},
    justwatch: overrides.justwatch || {async getEpisodeSchedule() { return []; }},
    notify: overrides.notify || (async message => events.push(['notify', message])),
    logger: {info() {}, warn() {}, error() {}}, now: () => now,
    siteScanIntervalHours: 6, embyCheckIntervalMinutes: 5, justWatchIntervalHours: 24
  });
  return {orchestrator, events, repository};
}

test('no complete source set schedules the next site scan in six hours', async () => {
  const f = fixture();
  assert.equal(await f.orchestrator.checkSites('root-1'), 'waiting');
  assert.deepEqual(f.events.at(-1), ['next-site', 'root-1', {checkedAt: now,
    nextCheckAt: new Date('2026-12-18T07:00:00.000Z')}]);
});

test('captures Emby baseline before one workflow and records it immediately after Start', async () => {
  const groups = [{name: 'Show 1080p', quality: '1080p', links: ['https://archive.example/new.rar']}];
  const f = fixture({scanner: {async scanSources() { f.events.push('scan'); return groups; }},
    checker: {async captureCoverage() { f.events.push('baseline'); return {episodes: [1]}; }},
    runner: {async runWorkflow() { f.events.push('workflow'); return {workflowId: 'child-2',
      rarLinks: groups[0].links, startedAt: '2026-12-18T01:01:00.456Z'}; }}});
  assert.equal(await f.orchestrator.checkSites('root-1'), 'started');
  assert.deepEqual(f.events.slice(0, 5).map(event => Array.isArray(event) ? event[0] : event),
    ['load', 'scan', 'baseline', 'workflow', 'append']);
  assert.deepEqual(f.events[5], ['waiting-emby', 'root-1', {baseline: {episodes: [1]}, checkedAt: now,
    nextCheckAt: new Date('2026-12-18T01:06:00.456Z')}]);
  assert.equal(f.events[6][0], 'notify');
});

test('waiting for Emby schedules another check five minutes after the last check', async () => {
  const f = fixture({root: {status: 'waiting_emby'}});
  assert.equal(await f.orchestrator.checkEmby('root-1'), 'waiting');
  assert.deepEqual(f.events.at(-1), ['still-waiting', 'root-1', {coverage: {episodes: [1]}, checkedAt: now,
    nextCheckAt: new Date('2026-12-18T01:05:00.000Z')}]);
});

test('Emby alone moves waiting to active and never queries TaskFlow', async () => {
  const f = fixture({root: {status: 'waiting_emby'}, checker: {async checkEmby() {
    return {state: 'active', coverage: {episodes: [1, 2]}}; }}});
  assert.equal(await f.orchestrator.checkEmby('root-1'), 'active');
  assert.equal(f.events.at(-1)[0], 'active');
});

test('one operational error is persisted and notified once then root is released', async () => {
  let notifications = 0;
  const f = fixture({scanner: {async scanSources() { throw Object.assign(new Error('landing_unavailable'),
    {phase: 'landing', detail: 'landing_unavailable'}); }}, notify: async () => { notifications++; }});
  assert.equal(await f.orchestrator.checkSites('root-1'), 'error');
  assert.equal(f.events.filter(event => Array.isArray(event) && event[0] === 'error').length, 1);
  assert.equal(notifications, 1);
  assert.equal(await f.orchestrator.checkSites('root-1'), 'error');
  assert.equal(notifications, 2);
});

test('a concurrent operation on the same root returns busy', async () => {
  let release;
  const f = fixture({scanner: {async scanSources() { await new Promise(resolve => { release = resolve; }); return null; }}});
  const first = f.orchestrator.checkSites('root-1');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.orchestrator.isBusy('root-1'), true);
  assert.equal(f.orchestrator.activity('root-1'), 'sites');
  assert.equal(await f.orchestrator.checkSites('root-1'), 'busy');
  release();
  await first;
  assert.equal(f.orchestrator.isBusy('root-1'), false);
  assert.equal(f.orchestrator.activity('root-1'), null);
});

test('calendar errors preserve state and schedule the next informational refresh', async () => {
  const f = fixture({justwatch: {async getEpisodeSchedule() { throw new Error('justwatch_unavailable'); }}});
  assert.equal(await f.orchestrator.updateCalendar('root-1'), 'error');
  assert.equal(f.events.at(-1)[0], 'calendar');
  assert.equal(f.events.at(-1)[2].error.detail, 'justwatch_unavailable');
});

test('an automatic scan rechecks the deadline while a manual scan can run immediately', async () => {
  const f = fixture({root: {nextSiteCheckAt: new Date('2026-12-25T01:00:00Z')}});
  assert.equal(await f.orchestrator.checkSites('root-1', {dueAt: now}), 'skipped');
  assert.equal(await f.orchestrator.checkSites('root-1'), 'waiting');
  assert.equal(f.events.at(-1)[0], 'next-site');
});
