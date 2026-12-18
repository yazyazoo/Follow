const assert = require('node:assert/strict');
const test = require('node:test');

test('Emby returns the matching TMDB series and season episodes', async () => {
  const pages = [
    {TotalRecordCount: 1, Items: [{Id: 'series1', Type: 'Series', ProviderIds: {Tmdb: '100'}}]},
    {TotalRecordCount: 1, Items: [{Id: 'episode1', Type: 'Episode', SeriesId: 'series1'}]}
  ];
  const {EmbyClient} = require('../src/integrations/emby');
  const client = new EmbyClient({baseUrl: 'https://emby.example', token: 'secret', timeoutMs: 1000,
    fetcher: async () => ({ok: true, json: async () => pages.shift()})});
  const items = await client.getSeasonItems({tmdbId: 100, seasonNumber: 2});
  assert.deepEqual(items.map(item => item.Id), ['series1', 'episode1']);
});
