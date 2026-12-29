const assert = require('node:assert/strict');
const test = require('node:test');

const {createApp} = require('../src/app');
const {followDto} = require('../src/api/webui');

test('protects WebUI and exposes obfuscated RAR episodes only as display metadata', async () => {
  const root = {rootWorkflowId: 'root-1', followEnabled: true, status: 'active', tmdbId: 42,
    seasonNumber: 2, nextSiteCheckAt: new Date('2026-12-18T07:00:00Z'), nextEmbyCheckAt: null,
    episodeSchedule: [{episodeNumber: 3, date: '2026-12-25', available: false}],
    embyCoverage: {episodes: [1, 2]}, lastError: null, registration: {title: 'Show',
      selectedQualities: ['1080p'], versions: [{quality: '1080p', videoCodec: 'HEVC/H.265',
        siteId: 'hditaliabits', articleUrl: 'https://hditaliabits.online/show'}]}};
  const repository = {async listRoots() { return [root]; }, async setSiteWaitDays(id, days) {
    if (id !== root.rootWorkflowId) return null;
    root.siteWaitDays = days;
    return root;
  }, async listRuns() { return [{runNumber: 1,
    workflowId: 'root-1', rarLinks: ['https://archive.example/Show.S02E01.1080p.part01.rar'],
    startedAt: new Date('2026-12-11T01:00:00Z')}, {runNumber: 2, workflowId: 'child-2',
    rarLinks: ['https://archive.example/Show.S02303.1080p.part01.rar'],
    startedAt: new Date('2026-12-18T01:00:00Z')}]; }};
  const orchestrator = {async checkSites() { return 'busy'; }, async checkEmby() { return 'waiting'; },
    async updateCalendar() { return 'updated'; }, async resume(id, state) { return state; }};
  const app = createApp({config: {server: {apiToken: 'api', webUsername: 'operator', webPassword: 'token'}},
    repository, orchestrator, logger: {error() {}}});
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    assert.equal((await fetch(`${base}/`)).status, 401);
    const headers = {authorization: `Basic ${Buffer.from('operator:token').toString('base64')}`};
    assert.equal((await fetch(`${base}/`, {headers})).status, 200);
    const response = await fetch(`${base}/webui/api/follows`, {headers});
    const [follow] = await response.json();
    assert.deepEqual(follow.embyCoverage, {episodes: [1, 2]});
    assert.deepEqual(follow.runs.map(run => run.workflowId), ['root-1', 'child-2']);
    assert.equal(follow.runs[1].rarCount, 1);
    assert.deepEqual(follow.runs[1].episodes, [3]);
    assert.equal(follow.sources[0].videoCodec, 'HEVC/H.265');
    assert.equal(follow.siteWaitDays, 7);

    const waitPath = base + '/webui/api/follows/root-1/site-wait';
    const waitHeaders = {...headers, 'content-type': 'application/json'};
    const waitRequest = (days, requestHeaders) => fetch(waitPath, {
      method: 'PATCH', headers: requestHeaders, body: JSON.stringify({days})
    });
    assert.equal((await waitRequest(2, waitHeaders)).status, 403);
    const mutationHeaders = {...waitHeaders, 'x-requested-with': 'XMLHttpRequest'};
    assert.equal((await waitRequest(0, mutationHeaders)).status, 400);
    assert.deepEqual(await (await waitRequest(2.5, mutationHeaders)).json(), {siteWaitDays: 2.5});
    const [updated] = await (await fetch(base + '/webui/api/follows', {headers})).json();
    assert.equal(updated.siteWaitDays, 2.5);

    const busy = await fetch(`${base}/webui/api/follows/root-1/check-sites`, {method: 'POST',
      headers: {...headers, 'x-requested-with': 'XMLHttpRequest'}});
    assert.equal(busy.status, 409);
    assert.deepEqual(await busy.json(), {error: 'follow_busy'});
  } finally { await new Promise(resolve => server.close(resolve)); }
});

test('exposes imported Italian calendar dates alongside normalized dates', () => {
  const episodeSchedule = [
    {episodeNumber: 1, date: '2026-12-01', available: true,
      offers: [{availableFromTime: '2026-12-04T22:00:00Z'}]},
    {episodeNumber: 2, originalReleaseDate: '2026-12-08', available: true,
      offers: [{availableFromTime: '2026-12-12T05:00:00Z'}, {availableFromTime: '2026-12-08T23:30:00Z'}],
      upcomingReleases: [{releaseDate: '2026-12-07'}]},
    {episodeNumber: 3, originalReleaseDate: '2026-12-21', available: false,
      offers: [{availableFromTime: null}], upcomingReleases: [{releaseDate: '2026-12-30'},
        {releaseDate: '2026-12-22'}]},
    {episodeNumber: 4, originalReleaseDate: '2026-12-29', available: false,
      upcomingReleases: [{releaseDate: '2026-02-31'}]}
  ];
  const follow = followDto({episodeSchedule}, []);
  assert.deepEqual(follow.episodeSchedule.map(episode => [episode.date, episode.available]), [
    ['2026-12-01', true], ['2026-12-09', true], ['2026-12-22', false], [null, false]
  ]);
  assert.equal(episodeSchedule[1].date, undefined);
});

test('protects the log controls and removal with WebUI auth and the mutation header', async t => {
  const {createLogger} = require('../src/logging');
  const logger = createLogger({level: 'info', output() {}});
  const removed = [];
  const repository = {async purge(id) { removed.push(id); return 1; }};
  const orchestrator = {isBusy: id => id === 'busy-1'};
  const app = createApp({config: {server: {apiToken: 'api', webUsername: 'operator', webPassword: 'local-token'}},
    repository, orchestrator, logger});
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = 'http://127.0.0.1:' + server.address().port + '/webui/api';
  const auth = {authorization: 'Basic ' + Buffer.from('operator:local-token').toString('base64')};
  const headers = {...auth, 'x-requested-with': 'XMLHttpRequest', 'content-type': 'application/json'};
  const patch = (level, requestHeaders) => fetch(base + '/log-level', {method: 'PATCH',
    headers: requestHeaders, body: JSON.stringify({level})});
  const read = () => fetch(base + '/logs', {headers: auth});

  logger.debug('unrecorded');
  logger.warn('brave_launch_failed', {output: [{stream: 'stderr', message: 'Example'}], exitCode: 9,
    password: 'fixture-secret'});
  assert.equal((await fetch(base + '/logs')).status, 401);
  assert.equal((await patch('debug', {'content-type': 'application/json'})).status, 401);
  assert.equal((await patch('debug', {...auth, 'content-type': 'application/json'})).status, 403);
  assert.equal((await patch('trace', headers)).status, 400);
  assert.deepEqual(await (await patch('debug', headers)).json(), {level: 'debug'});
  logger.debug('now_recorded');
  const response = await read();
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const data = await response.json();
  assert.equal(data.level, 'debug');
  assert.deepEqual(data.entries.map(row => row.message), ['brave_launch_failed', 'now_recorded']);
  assert.equal(data.entries[0].context.password, '[REDACTED]');
  assert.equal(data.entries[0].context.exitCode, 9);

  const remove = (id, requestHeaders) => fetch(base + '/follows/' + id, {method: 'DELETE', headers: requestHeaders});
  assert.equal((await remove('root-1', {})).status, 401);
  assert.equal((await remove('root-1', auth)).status, 403);
  assert.equal((await remove('busy-1', headers)).status, 409);
  assert.equal((await remove('root-1', headers)).status, 204);
  assert.deepEqual(removed, ['root-1']);
});

test('counts all episodes in a compact TitanHD pack without filling gaps on other sites', () => {
  const runs = [{runNumber: 1, workflowId: 'root-1', rarLinks: [
    'https://archive.example/Show.S06E01E04.2160p.part01.rar',
    'https://archive.example/Show.S06E01E04.1080p.part01.rar'
  ]}, {runNumber: 2, workflowId: 'child-2', rarLinks: [
    'https://archive.example/Show.S06E07-E09.1080p.part01.rar'
  ]}, {runNumber: 3, workflowId: 'child-3', rarLinks: [
    'https://archive.example/Show.S06E10-1080p.part01.rar'
  ]}];
  const root = {seasonNumber: 6, registration: {submittedEpisodes: [1, 4], versions: [
    {siteId: 'titanhd', quality: '2160p'}, {siteId: 'titanhd', quality: '1080p'}
  ]}};
  assert.deepEqual(followDto(root, runs).runs.map(run => run.episodes), [[1, 2, 3, 4], [7, 8, 9], [10]]);
  root.registration.versions[0].siteId = 'hditaliabits';
  assert.deepEqual(followDto(root, runs).runs[0].episodes, [1, 4]);
  assert.deepEqual(followDto(root, [{...runs[0], rarLinks: []}]).runs[0].episodes, [1, 4]);
});

test('reads Emby coverage for an active historical run through the authenticated WebUI', async t => {
  const root = {rootWorkflowId: 'root-1', status: 'active', seasonNumber: 6};
  const calls = [];
  const app = createApp({
    config: {server: {apiToken: 'api', webUsername: 'operator', webPassword: 'local-token'}},
    repository: {async getRoot(id) { return id === root.rootWorkflowId ? root : null; }},
    orchestrator: {},
    checker: {async captureCoverage(value) {
      calls.push(value);
      return {episodes: [1, 2, 3, 4]};
    }},
    logger: {error() {}}
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = 'http://127.0.0.1:' + server.address().port + '/webui/api/follows/';
  const headers = {authorization: 'Basic ' + Buffer.from('operator:local-token').toString('base64')};
  assert.equal((await fetch(base + 'root-1/emby-coverage')).status, 401);
  assert.equal((await fetch(base + 'other/emby-coverage', {headers})).status, 404);
  assert.deepEqual(await (await fetch(base + 'root-1/emby-coverage', {headers})).json(), {episodes: [1, 2, 3, 4]});
  assert.deepEqual(calls, [root]);
  assert.equal(root.status, 'active');
});

test('reports wait, scans and Emby checks through the authenticated status route', async t => {
  const waitUntil = new Date(Date.now() + 60_000);
  const root = {rootWorkflowId: 'root-status', followEnabled: true, status: 'active',
    siteWaitUntil: waitUntil, nextSiteCheckAt: waitUntil};
  let activity = null;
  const app = createApp({
    config: {server: {apiToken: 'api', webUsername: 'operator', webPassword: 'local-token'}},
    repository: {async listRoots() { return [root]; }},
    orchestrator: {activity() { return activity; }},
    logger: {error() {}}
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const url = 'http://127.0.0.1:' + server.address().port + '/webui/api/follows/statuses';
  const headers = {authorization: 'Basic ' + Buffer.from('operator:local-token').toString('base64')};
  const get = async () => (await (await fetch(url, {headers})).json())[0];
  assert.equal((await fetch(url)).status, 401);
  assert.deepEqual(await get(), {
    rootWorkflowId: root.rootWorkflowId, followEnabled: true, status: 'active', displayStatus: 'site_timeout',
    siteWaitUntil: waitUntil.toISOString(), siteCheckFromAt: null,
    nextSiteCheckAt: waitUntil.toISOString(), nextEmbyCheckAt: null
  });
  activity = 'sites';
  assert.equal((await get()).displayStatus, 'scanning_sites');
  activity = null;
  root.siteWaitUntil = new Date(0);
  assert.equal((await get()).displayStatus, 'active');
  root.status = 'waiting_emby';
  assert.equal((await get()).displayStatus, 'waiting_emby');
  activity = 'emby';
  assert.equal((await get()).displayStatus, 'checking_emby');
  root.status = 'completed';
  assert.equal((await get()).displayStatus, 'completed');
  root.status = 'error';
  assert.equal((await get()).displayStatus, 'error');
  root.followEnabled = false;
  assert.equal((await get()).displayStatus, 'disabled');
});
