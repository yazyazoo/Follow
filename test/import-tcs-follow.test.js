const assert = require('node:assert/strict');
const {after, before, test} = require('node:test');
const {createDatabase} = require('../src/db');
const {importTcsFollowRows} = require('../src/import-tcs-follow');
const {FollowRepository} = require('../src/repository');
const {databaseUrl, resetDatabase} = require('./postgres-helper');

const CUTOVER = new Date('2026-12-23T12:00:00.000Z');
let db;

const registration = {
  schemaVersion: 1,
  rootWorkflowId: 'root-1',
  tmdbId: 42,
  seasonNumber: 2,
  title: 'Imported Show',
  selectedQualities: ['1080p'],
  versions: [{quality: '1080p', siteId: 'titanhd', articleUrl: 'https://titanhd.space/show'}]
};

const sourceRows = [{
  id: '11', root_workflow_id: 'root-1', workflow_id: 'root-1', run_number: 1,
  rar_links: ['https://files.example/initial.rar'], registration, tmdb_id: '42', season_number: 2,
  follow_enabled: true, status: 'waiting',
  next_landing_check_at: new Date('2026-12-23T10:00:00.000Z'),
  last_landing_check_at: new Date('2026-12-23T06:00:00.000Z'), last_error: null,
  started_at: new Date('2026-12-20T08:00:00.000Z'), created_at: new Date('2026-12-20T08:01:00.000Z'),
  last_jw_check_at: new Date('2026-12-22T12:00:00.000Z'),
  next_jw_check_at: new Date('2026-12-24T12:00:00.000Z'), pending_episodes: [3],
  expected_episode_count: 10,
  episode_schedule: [{episodeNumber: 3, date: '2026-12-25', available: true}]
}, {
  id: '12', root_workflow_id: 'root-1', workflow_id: 'child-2', run_number: 2,
  rar_links: ['https://files.example/Show.S02303.rar'], registration: null, tmdb_id: null,
  season_number: null, follow_enabled: null, status: null, next_landing_check_at: null,
  last_landing_check_at: null, last_error: null,
  started_at: new Date('2026-12-22T08:00:00.000Z'), created_at: new Date('2026-12-22T08:01:00.000Z'),
  last_jw_check_at: null, next_jw_check_at: null, pending_episodes: [],
  expected_episode_count: null, episode_schedule: []
}];

before(async () => {
  await resetDatabase();
  db = createDatabase({url: databaseUrl});
});

after(async () => db?.close());

test('imports every TCS Follow run while mapping only autonomous state', async () => {
  const result = await importTcsFollowRows({db, rows: sourceRows, cutoverAt: CUTOVER});
  assert.deepEqual(result, {rows: 2, roots: 1, children: 1});

  const repository = new FollowRepository({db, now: () => CUTOVER});
  const root = await repository.getRoot('root-1');
  assert.equal(root.id, '11');
  assert.equal(root.status, 'active');
  assert.equal(root.siteWaitDays, 7);
  assert.equal(root.nextSiteCheckAt.toISOString(), '2026-12-29T08:00:00.000Z');
  assert.deepEqual(await repository.listDueSites(CUTOVER), []);
  assert.equal(root.lastSiteCheckAt.toISOString(), '2026-12-23T06:00:00.000Z');
  assert.equal(root.lastJwCheckAt.toISOString(), '2026-12-22T12:00:00.000Z');
  assert.equal(root.nextJwCheckAt.toISOString(), '2026-12-24T12:00:00.000Z');
  assert.deepEqual(root.pendingEpisodes, [3]);
  assert.equal(root.expectedEpisodeCount, 10);
  assert.deepEqual(root.episodeSchedule, sourceRows[0].episode_schedule);
  assert.deepEqual(root.registration, registration);

  const runs = await repository.listRuns('root-1');
  assert.deepEqual(runs.map(run => ({id: run.id, workflowId: run.workflowId,
    runNumber: run.runNumber, rarLinks: run.rarLinks,
    startedAt: run.startedAt.toISOString(), createdAt: run.createdAt.toISOString()})), [{
    id: '11', workflowId: 'root-1', runNumber: 1,
    rarLinks: ['https://files.example/initial.rar'],
    startedAt: '2026-12-20T08:00:00.000Z', createdAt: '2026-12-20T08:01:00.000Z'
  }, {
    id: '12', workflowId: 'child-2', runNumber: 2,
    rarLinks: ['https://files.example/Show.S02303.rar'],
    startedAt: '2026-12-22T08:00:00.000Z', createdAt: '2026-12-22T08:01:00.000Z'
  }]);

  await assert.rejects(importTcsFollowRows({db, rows: sourceRows, cutoverAt: CUTOVER}),
    {code: 'follow_import_target_not_empty'});
});
