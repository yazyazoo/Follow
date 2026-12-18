const assert = require('node:assert/strict');
const test = require('node:test');

test('JustWatch returns an Italian informational schedule including episode zero', async () => {
  const replies = [
    {data: {popularTitles: {edges: [{node: {id: 'show', objectType: 'SHOW',
      content: {externalIds: {tmdbId: '100'}}}}]}}},
    {data: {node: {seasons: [{id: 'season', content: {seasonNumber: 2}}]}}},
    {data: {node: {episodes: [
      {content: {episodeNumber: 0, originalReleaseDate: '2026-12-01'}, offers: []},
      {content: {episodeNumber: 1, originalReleaseDate: '2026-12-08'}, offers: [{id: 'offer'}]}
    ]}}}
  ];
  const bodies = [];
  const {JustWatchClient} = require('../src/integrations/justwatch');
  const client = new JustWatchClient({baseUrl: 'https://apis.justwatch.com', timeoutMs: 1000, throttleMs: 0,
    sleep: async () => {}, fetcher: async (url, options) => { bodies.push(JSON.parse(options.body));
      return {ok: true, json: async () => replies.shift()}; }});
  assert.deepEqual(await client.getEpisodeSchedule({title: 'Series', tmdbId: 100, seasonNumber: 2}), [
    {episodeNumber: 0, date: '2026-12-01', available: false},
    {episodeNumber: 1, date: '2026-12-08', available: true}
  ]);
  assert.equal(bodies.every(body => body.variables.country === 'IT' && body.variables.language === 'it'), true);
});
