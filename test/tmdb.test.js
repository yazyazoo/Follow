const assert = require('node:assert/strict');
const test = require('node:test');

test('TMDB returns the positive season episode count', async () => {
  let observed;
  const {TmdbClient} = require('../src/integrations/tmdb');
  const client = new TmdbClient({baseUrl: 'https://api.themoviedb.org', token: 'secret', timeoutMs: 1000,
    fetcher: async (url, options) => { observed = {url, options}; return {
      ok: true, json: async () => ({episodes: [{episode_number: 1}, {episode_number: 2}]})}; }});
  assert.equal(await client.getSeasonEpisodeCount({tmdbId: 100, seasonNumber: 2}), 2);
  assert.equal(observed.url.searchParams.get('api_key'), 'secret');
  assert.equal(observed.options.headers.authorization, undefined);
});
