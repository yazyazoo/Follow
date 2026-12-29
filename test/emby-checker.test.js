const assert = require('node:assert/strict');
const test = require('node:test');

const {createEmbyChecker} = require('../src/application/emby-checker');

const root = {tmdbId: 42, seasonNumber: 1, registration: {selectedQualities: ['1080p']},
  embyBaseline: {episodes: [1]}, expectedRunEpisodes: null};
function items(numbers) { return [{Id: 'series', Type: 'Series', ProviderIds: {Tmdb: '42'}},
  ...numbers.map(number => ({Id: `e${number}`, Type: 'Episode', SeriesId: 'series', ParentIndexNumber: 1,
    IndexNumber: number, MediaSources: [{Protocol: 'File', Path: `C:\\media\\e${number}.mkv`,
      MediaStreams: [{Type: 'Video', Width: 1920, Height: 1080}]}]}))]; }

test('waits while common Emby coverage has not grown from the saved baseline', async () => {
  const checker = createEmbyChecker({emby: {async getSeasonItems() { return items([1]); }},
    tmdb: {async getSeasonEpisodeCount() { return 10; }}});
  assert.deepEqual(await checker.checkEmby(root), {state: 'waiting', coverage: {episodes: [1]}});
});

test('returns active when common coverage grows', async () => {
  const checker = createEmbyChecker({emby: {async getSeasonItems() { return items([1, 2]); }},
    tmdb: {async getSeasonEpisodeCount() { return 10; }}});
  assert.deepEqual(await checker.checkEmby(root), {state: 'active', coverage: {episodes: [1, 2]}});
});

test('reconfirms TMDB and completes only with full Emby coverage', async () => {
  let tmdbCalls = 0;
  const checker = createEmbyChecker({emby: {async getSeasonItems() { return items([1, 2]); }},
    tmdb: {async getSeasonEpisodeCount() { tmdbCalls++; return 2; }}});
  assert.deepEqual(await checker.checkEmby(root),
    {state: 'completed', coverage: {episodes: [1, 2]}, totalEpisodes: 2});
  assert.equal(tmdbCalls, 1);
});

test('waits for both explicitly selected episodes before completing the season', async () => {
  const expectedRun = {...root, expectedRunEpisodes: [2, 3]};
  let present = [1, 2];
  let total = 2;
  const checker = createEmbyChecker({emby: {async getSeasonItems() { return items(present); }},
    tmdb: {async getSeasonEpisodeCount() { return total; }}});
  assert.deepEqual(await checker.checkEmby(expectedRun), {state: 'waiting', coverage: {episodes: [1, 2]}});
  present = [1, 3];
  total = 3;
  assert.deepEqual(await checker.checkEmby(expectedRun), {state: 'waiting', coverage: {episodes: [1, 3]}});
  present = [1, 2, 3];
  assert.deepEqual(await checker.checkEmby(expectedRun),
    {state: 'completed', coverage: {episodes: [1, 2, 3]}, totalEpisodes: 3});
});

test('old registrations without submitted episodes are not checked retroactively', async () => {
  let embyCalls = 0;
  const checker = createEmbyChecker({emby: {async getSeasonItems() { embyCalls++; return items([]); }},
    tmdb: {async getSeasonEpisodeCount() { return 10; }}});
  assert.deepEqual(await checker.checkEmby({...root, embyBaseline: null, expectedRunEpisodes: null}),
    {state: 'active', coverage: null, legacy: true});
  assert.equal(embyCalls, 0);
});
