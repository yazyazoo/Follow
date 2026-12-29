const assert = require('node:assert/strict');
const {after, before, test} = require('node:test');
const {createDatabase} = require('../src/db');
const {createApp} = require('../src/app');
const {createOrchestrator} = require('../src/application/orchestrator');
const {FollowRepository} = require('../src/repository');
const {databaseUrl, resetDatabase} = require('./postgres-helper');

const NOW = new Date('2026-12-18T12:00:00.000Z');
let db;
let repository;

function registration(id, overrides = {}) {
  const submittedEpisodes = overrides.submittedEpisodes;
  const body = {
    schemaVersion: 1,
    tmdbId: 328853,
    seasonNumber: 1,
    title: 'Simple Follow',
    rootWorkflowId: id,
    selectedQualities: ['2160p', '1080p'],
    versions: [
      {quality: '2160p', sourceVariantKey: 'uhd', landingUrl: 'https://source.example/uhd'},
      {quality: '1080p', sourceVariantKey: 'fhd', landingUrl: 'https://source.example/fhd'}
    ]
  };
  if (submittedEpisodes !== undefined) body.submittedEpisodes = submittedEpisodes;
  return {
    rootWorkflowId: id,
    workflowId: id,
    tmdbId: 328853,
    seasonNumber: 1,
    rarLinks: [`https://files.example/${id}-initial.rar`],
    registration: body,
    startedAt: new Date('2026-12-18T11:00:00.000Z')
  };
}

before(async () => {
  await resetDatabase();
  db = createDatabase({url: databaseUrl});
  repository = new FollowRepository({db, now: () => NOW, embyCheckIntervalMinutes: 5});
});

after(async () => db?.close());

test('registration is idempotent and selects the initial state from submittedEpisodes', async () => {
  const input = registration('root-initial', {submittedEpisodes: [0, 1, 2]});
  const first = await repository.register(input);
  const duplicate = await repository.register(input);

  assert.equal(first.created, true);
  assert.equal(duplicate.created, false);
  assert.equal(first.root.status, 'waiting_emby');
  assert.equal(first.root.nextEmbyCheckAt.toISOString(), '2026-12-18T11:05:00.000Z');
  assert.deepEqual(first.root.expectedRunEpisodes, [0, 1, 2]);
  assert.equal(first.root.nextSiteCheckAt, null);
  await assert.rejects(repository.register({...input, registration: {...input.registration, title: 'Changed'}}),
    {code: 'registration_conflict'});

  const historical = await repository.register(registration('root-historical'));
  assert.equal(historical.root.status, 'active');
  assert.equal(historical.root.nextSiteCheckAt.toISOString(), NOW.toISOString());
  assert.equal(historical.root.nextEmbyCheckAt, null);
});

test('run history includes the root and numbered children while links form the consumed set', async () => {
  await repository.register(registration('root-runs'));
  const second = await repository.appendRun({
    rootWorkflowId: 'root-runs', workflowId: 'run-2',
    rarLinks: ['https://files.example/new-2.rar'], startedAt: new Date('2026-12-18T12:05:00.000Z')
  });
  const third = await repository.appendRun({
    rootWorkflowId: 'root-runs', workflowId: 'run-3',
    rarLinks: ['https://files.example/new-3.rar'], startedAt: new Date('2026-12-18T12:10:00.000Z')
  });

  assert.equal(second.runNumber, 2);
  assert.equal(third.runNumber, 3);
  assert.deepEqual((await repository.listRuns('root-runs')).map(run => run.workflowId),
    ['root-runs', 'run-2', 'run-3']);
  assert.deepEqual(await repository.listConsumedLinks('root-runs'), [
    'https://files.example/new-2.rar',
    'https://files.example/new-3.rar',
    'https://files.example/root-runs-initial.rar'
  ]);
  await assert.rejects(repository.appendRun({
    rootWorkflowId: 'root-runs', workflowId: 'run-overlap',
    rarLinks: ['https://files.example/new-2.rar'], startedAt: NOW
  }), {code: 'links_already_consumed'});
});

test('state transitions drive due lists while calendar updates stay informational', async () => {
  await repository.register(registration('root-state'));
  assert.deepEqual(await repository.listDueSites(new Date('2026-12-18T18:00:00.000Z')), []);
  assert.deepEqual((await repository.listDueSites(new Date('2026-12-25T13:00:00.000Z')))
    .map(root => root.rootWorkflowId), ['root-historical', 'root-state', 'root-runs']);

  await repository.markWaitingEmby('root-state', {
    baseline: {'2160p': [1], '1080p': [1]},
    checkedAt: NOW,
    nextCheckAt: new Date('2026-12-18T12:05:00.000Z')
  });
  assert.deepEqual((await repository.listDueEmby(new Date('2026-12-18T12:05:00.000Z')))
    .map(root => root.rootWorkflowId), ['root-initial', 'root-state']);

  const beforeCalendar = await repository.getRoot('root-state');
  const scheduled = await repository.updateEpisodeSchedule('root-state', {
    schedule: [{episodeNumber: 2, date: '2026-12-25'}],
    checkedAt: NOW,
    nextCheckAt: new Date('2026-12-19T12:00:00.000Z')
  });
  assert.equal(scheduled.status, 'waiting_emby');
  assert.equal(scheduled.nextEmbyCheckAt.toISOString(), beforeCalendar.nextEmbyCheckAt.toISOString());
  assert.deepEqual(scheduled.episodeSchedule, [{episodeNumber: 2, date: '2026-12-25'}]);
  assert.equal((await repository.listCalendarDue(new Date('2026-12-20T00:00:00.000Z')))
    .some(root => root.rootWorkflowId === 'root-state'), true);

  await repository.markActive('root-state', {
    coverage: {'2160p': [1, 2], '1080p': [1, 2]},
    checkedAt: new Date('2026-12-18T12:06:00.000Z'),
    nextCheckAt: new Date('2026-12-18T18:06:00.000Z')
  });
  const failed = await repository.markError('root-state', {
    phase: 'scan', detail: 'site unavailable', at: new Date('2026-12-18T18:07:00.000Z')
  });
  assert.equal(failed.status, 'error');
  assert.equal(failed.nextSiteCheckAt, null);
  assert.equal(failed.nextCalendarCheckAt, null);
  assert.equal((await repository.listCalendarDue(new Date('2026-12-20T00:00:00.000Z')))
    .some(root => root.rootWorkflowId === 'root-state'), false);

  const resumed = await repository.resume('root-state', 'waiting_emby');
  assert.equal(resumed.status, 'waiting_emby');
  assert.equal(resumed.nextEmbyCheckAt.toISOString(), NOW.toISOString());
  await repository.complete('root-state', {
    coverage: {'2160p': [1, 2], '1080p': [1, 2]}, totalEpisodes: 2, at: NOW
  });
  assert.equal((await repository.listDueEmby(new Date('2026-12-20T00:00:00.000Z')))
    .some(root => root.rootWorkflowId === 'root-state'), false);
  assert.equal(await repository.purge('root-state'), 1);
  assert.equal(await repository.getRoot('root-state'), null);
});

test('landing update changes only the selected source variant', async () => {
  await repository.register(registration('root-landing'));
  const updated = await repository.updateLanding('root-landing', {
    sourceVariantKey: 'uhd', quality: '2160p', type: 'controlc', url: 'https://controlc.com/new'
  });
  assert.equal(updated.registration.versions[0].landingUrl, 'https://controlc.com/new');
  assert.equal(updated.registration.versions[1].landingUrl, 'https://source.example/fhd');
});

test('missing JustWatch timers are due only in the calendar', async () => {
  await repository.register(registration('calendar-no-timer'));
  await repository.register(registration('calendar-disabled'));
  await repository.setEnabled('calendar-disabled', false);
  await db.query("UPDATE follow_runs SET next_jw_check_at = NULL WHERE root_workflow_id IN ('calendar-no-timer', 'calendar-disabled')");
  const eligible = rows => rows.some(root => root.rootWorkflowId === 'calendar-no-timer');
  const calendar = await repository.listCalendarDue(NOW);
  assert.equal(eligible(calendar), true);
  assert.equal(calendar.some(root => root.rootWorkflowId === 'calendar-disabled'), false);
  assert.equal(eligible(await repository.listDueSites(NOW)), false);
  assert.equal(eligible(await repository.listDueEmby(NOW)), false);
  const checked = await repository.updateEpisodeSchedule('calendar-no-timer', {
    schedule: [], checkedAt: NOW, nextCheckAt: new Date('2026-12-19T12:00:00.000Z')
  });
  assert.equal(checked.status, 'active');
  assert.equal(checked.nextSiteCheckAt.toISOString(), NOW.toISOString());
  assert.equal(eligible(await repository.listCalendarDue(NOW)), false);
});

test('each season waits from the latest run, then follows the regular site interval', async () => {
  const id = 'root-site-wait';
  await repository.register(registration(id));
  const due = async at => (await repository.listDueSites(new Date(at))).some(root => root.rootWorkflowId === id);
  const setting = () => repository.getRoot(id);
  assert.equal((await setting()).siteWaitDays, 7);
  assert.equal((await setting()).nextSiteCheckAt.toISOString(), '2026-12-25T11:00:00.000Z');
  assert.equal(await due('2026-12-25T10:59:59Z'), false);
  assert.equal(await due('2026-12-25T11:00:00Z'), true);

  await repository.setSiteWaitDays(id, 2.5);
  const listed = (await repository.listRoots()).find(root => root.rootWorkflowId === id);
  assert.equal(listed.siteWaitDays, 2.5);
  assert.equal(listed.nextSiteCheckAt.toISOString(), '2026-12-20T23:00:00.000Z');
  await repository.appendRun({
    rootWorkflowId: id, workflowId: 'site-wait-run-2', rarLinks: ['https://files.example/site-wait-run2.rar'],
    startedAt: new Date('2026-12-22T09:00:00Z')
  });
  const firstScan = new Date('2026-12-24T21:00:00Z');
  assert.equal((await setting()).nextSiteCheckAt.toISOString(), firstScan.toISOString());
  assert.equal(await due('2026-12-24T20:59:59Z'), false);
  assert.equal(await due(firstScan), true);
  const next = new Date('2026-12-25T03:00:00Z');
  await repository.scheduleNextSiteCheck(id, {checkedAt: firstScan, nextCheckAt: next});
  assert.equal(await due('2026-12-25T02:59:59Z'), false);
  assert.equal(await due(next), true);
  assert.equal((await repository.getRoot('root-historical')).siteWaitDays, 7);
});

test('only the operator API can set expected episodes on the latest waiting run', async t => {
  const rootId = 'root-expected';
  const workflowId = 'expected-run-2';
  await repository.register(registration(rootId));
  await repository.appendRun({rootWorkflowId: rootId, workflowId, startedAt: NOW,
    rarLinks: ['https://files.example/expected-run-2.rar']});
  const nextEmbyCheckAt = new Date('2026-12-18T12:05:00.000Z');
  await repository.markWaitingEmby(rootId, {baseline: {episodes: [1]}, checkedAt: NOW, nextCheckAt: nextEmbyCheckAt});

  const logger = {error() {}, warn() {}};
  const orchestrator = createOrchestrator({repository, logger});
  const app = createApp({config: {server: {apiToken: 'remote-token', webUsername: 'operator', webPassword: 'local-token'}},
    repository, orchestrator, logger});
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = 'http://127.0.0.1:' + server.address().port + '/webui/api/follows';
  const baseHeaders = {'content-type': 'application/json', 'x-requested-with': 'XMLHttpRequest'};
  const auth = {authorization: 'Basic ' + Buffer.from('operator:local-token').toString('base64')};
  const headers = {...baseHeaders, ...auth};
  const patch = (root, run, body, requestHeaders = headers) =>
    fetch(base + '/' + root + '/runs/' + run + '/expected-episodes',
      {method: 'PATCH', headers: requestHeaders, body: JSON.stringify(body)});

  assert.equal((await patch(rootId, workflowId, {episodes: [2, 3]}, baseHeaders)).status, 401);
  assert.equal((await patch(rootId, workflowId, {episodes: [2, 3]}, {...baseHeaders, authorization: 'Bearer remote-token'})).status, 401);
  assert.equal((await patch(rootId, workflowId, {episodes: [2, 3]}, {...auth, 'content-type': 'application/json'})).status, 403);
  const invalid = await patch(rootId, workflowId, {episodes: [2, -3]});
  assert.equal(invalid.status, 400);
  assert.deepEqual(await invalid.json(), {error: 'invalid_expected_episodes'});
  assert.equal((await patch('nonexistent-root', workflowId, {episodes: [2, 3]})).status, 404);
  const previous = await patch(rootId, rootId, {episodes: [1]});
  assert.equal(previous.status, 409);
  assert.deepEqual(await previous.json(), {error: 'follow_run_not_current'});
  assert.equal((await repository.getRoot(rootId)).expectedRunEpisodes, null);

  const update = await patch(rootId, workflowId, {episodes: [3, 2, 3]});
  assert.equal(update.status, 200);
  assert.deepEqual(await update.json(), {rootWorkflowId: rootId, workflowId, expectedRunEpisodes: [2, 3]});
  const [view] = (await (await fetch(base, {headers: auth})).json()).filter(item => item.rootWorkflowId === rootId);
  assert.deepEqual(view.expectedRunEpisodes, [2, 3]);
  assert.equal(view.nextEmbyCheckAt, nextEmbyCheckAt.toISOString());

  await repository.complete(rootId, {coverage: {episodes: [1, 2, 3]}, totalEpisodes: 3, at: NOW});
  const completed = await patch(rootId, workflowId, {episodes: [2, 3]});
  assert.equal(completed.status, 409);
  assert.deepEqual(await completed.json(), {error: 'follow_not_waiting_emby'});
  assert.equal((await repository.getRoot(rootId)).expectedRunEpisodes, null);

  assert.equal((await fetch(base + '/' + rootId, {method: 'DELETE', headers})).status, 204);
  assert.deepEqual(await repository.listRuns(rootId), []);
  assert.ok(await repository.getRoot('root-initial'));
});

test('starts site checks from the date set by the operator until the next run', async t => {
  const id = 'root-site-check-from';
  const firstScan = new Date('2026-12-22T11:00:00.000Z');
  await repository.register(registration(id));
  const orchestrator = createOrchestrator({repository, now: () => firstScan, siteScanIntervalHours: 6,
    scanner: {async scanSources() { return null; }}});
  const app = createApp({config: {server: {apiToken: 'api', webUsername: 'operator', webPassword: 'local-token'}},
    repository, orchestrator, logger: {error() {}}});
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = 'http://127.0.0.1:' + server.address().port + '/webui/api/follows';
  const basic = {authorization: 'Basic ' + Buffer.from('operator:local-token').toString('base64')};
  const headers = {...basic, 'content-type': 'application/json', 'x-requested-with': 'XMLHttpRequest'};
  const patch = (at, auth = headers) => fetch(base + '/' + id + '/site-check-from', {
    method: 'PATCH', headers: auth, body: JSON.stringify({at})
  });
  const due = async at => (await repository.listDueSites(new Date(at))).some(root => root.rootWorkflowId === id);
  const initial = await repository.getRoot(id);
  assert.equal(initial.nextSiteCheckAt.toISOString(), '2026-12-25T11:00:00.000Z');
  assert.equal((await patch(firstScan.toISOString(), {})).status, 401);
  assert.equal((await patch(firstScan.toISOString(), {...basic, 'content-type': 'application/json'})).status, 403);
  assert.equal((await patch('2026-02-31T11:00:00.000Z')).status, 400);
  const response = await patch(firstScan.toISOString());
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {siteCheckFromAt: firstScan.toISOString()});
  const [view] = (await (await fetch(base, {headers: basic})).json()).filter(row => row.rootWorkflowId === id);
  assert.equal(view.siteCheckFromAt, firstScan.toISOString());
  assert.equal(view.nextSiteCheckAt, firstScan.toISOString());
  assert.equal(view.siteWaitDays, 7);
  assert.deepEqual((await repository.getRoot(id)).nextJwCheckAt, initial.nextJwCheckAt);
  assert.equal(await due('2026-12-22T10:59:59Z'), false);
  assert.equal(await due(firstScan), true);

  assert.equal(await orchestrator.checkSites(id, {dueAt: firstScan}), 'waiting');
  const retry = await repository.getRoot(id);
  assert.equal(retry.siteCheckFromAt.toISOString(), firstScan.toISOString());
  assert.equal(retry.nextSiteCheckAt.toISOString(), '2026-12-22T17:00:00.000Z');
  assert.equal(await due('2026-12-22T16:59:59Z'), false);
  assert.equal(await due('2026-12-22T17:00:00Z'), true);

  const startedAt = new Date('2026-12-22T17:00:00.000Z');
  await repository.appendRun({rootWorkflowId: id, workflowId: 'site-check-from-run-2', startedAt,
    rarLinks: ['https://files.example/site-check-from-run-2.rar']});
  const after = await repository.getRoot(id);
  assert.equal(after.siteCheckFromAt, null);
  assert.equal(after.nextSiteCheckAt.toISOString(), '2026-12-29T17:00:00.000Z');
  assert.equal(await due('2026-12-29T16:59:59Z'), false);
  assert.equal(await due('2026-12-29T17:00:00Z'), true);

  assert.equal((await patch('2026-12-28T09:00:00.000Z')).status, 200);
  const cleared = await patch(null);
  assert.equal(cleared.status, 200);
  assert.deepEqual(await cleared.json(), {siteCheckFromAt: null});
  assert.equal((await repository.getRoot(id)).nextSiteCheckAt.toISOString(), after.nextSiteCheckAt.toISOString());
});
