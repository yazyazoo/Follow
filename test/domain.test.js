const assert = require('node:assert/strict');
const test = require('node:test');

test('preparePackages preserves raw RAR links without decoding episode names', () => {
  const {preparePackages} = require('../src/domain/workflow-packages');
  const result = preparePackages([
    {name: 'Series UHD', quality: '2160p', links: ['https://files.example/random-a.rar']},
    {name: 'Series FHD', quality: '1080p', links: ['https://files.example/random-b.rar']}
  ]);
  assert.deepEqual(result.packages, [
    {name: 'Series UHD', links: ['https://files.example/random-a.rar']},
    {name: 'Series FHD', links: ['https://files.example/random-b.rar']}
  ]);
  assert.deepEqual(result.rarLinks, [
    'https://files.example/random-a.rar', 'https://files.example/random-b.rar'
  ]);
});

test('Emby coverage requires each requested quality and confirms a complete season', () => {
  const {embyEpisodeNumbers, isEmbySeasonComplete} = require('../src/domain/emby-completion');
  const series = {Type: 'Series', Id: 'series1', ProviderIds: {Tmdb: '100'}};
  const episode = number => ({
    Type: 'Episode', SeriesId: 'series1', ParentIndexNumber: 2, IndexNumber: number,
    Path: `/media/S02E${number}.mkv`, MediaSources: [
      {Protocol: 'File', Path: `/media/uhd-${number}.mkv`, Size: 10, MediaStreams: [{Type: 'Video', Height: 2160}]},
      {Protocol: 'File', Path: `/media/fhd-${number}.mkv`, Size: 10, MediaStreams: [{Type: 'Video', Height: 1080}]}
    ]
  });
  const items = [series, episode(1), episode(2)];
  const criteria = {tmdbId: 100, seasonNumber: 2, qualities: ['2160p', '1080p']};
  assert.deepEqual(embyEpisodeNumbers(criteria, items), [1, 2]);
  assert.equal(isEmbySeasonComplete({...criteria, expectedEpisodes: 2}, items), true);
});
