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
  const repository = {async listRoots() { return [root]; }, async listRuns() { return [{runNumber: 1,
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
