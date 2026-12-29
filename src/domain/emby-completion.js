const path = require('node:path');

// Stesso ordine dei profili TaskFlow: vince il primo che contiene entrambe le dimensioni.
const RESOLUTION_PROFILES = [
  {maxWidth: 640, maxHeight: 360, label: '360'},
  {maxWidth: 864, maxHeight: 480, label: '480'},
  {maxWidth: 776, maxHeight: 592, label: '576'},
  {maxWidth: 960, maxHeight: 544, label: '540'},
  {maxWidth: 1024, maxHeight: 576, label: '576'},
  {maxWidth: 1332, maxHeight: 720, label: '720'},
  {maxWidth: 1998, maxHeight: 1080, label: '1080'},
  {maxWidth: 2664, maxHeight: 1440, label: '1440'},
  {maxWidth: 4096, maxHeight: 2160, label: '2160'}
];

function validQualities(qualities) {
  return Array.isArray(qualities) && qualities.includes('1080p') &&
    (qualities.length === 1 || (qualities.length === 2 && qualities.includes('2160p')));
}

function validSeason({tmdbId, seasonNumber} = {}) {
  return Number.isSafeInteger(tmdbId) && tmdbId > 0 &&
    Number.isSafeInteger(seasonNumber) && seasonNumber >= 0;
}

function matchingSeries(tmdbId, items) {
  const series = items.filter(item => item?.Type === 'Series' &&
    (item.ProviderIds?.Tmdb === String(tmdbId) || item.ProviderIds?.Tmdb === tmdbId));
  if (series.length !== 1 || typeof series[0].Id !== 'string' ||
    !/^[a-zA-Z0-9_-]+$/.test(series[0].Id)) return null;
  return series[0];
}

function sourceQuality(source, item) {
  const file = source.Path;
  const itemPath = item?.Path;
  const strmWrapper = typeof itemPath === 'string' &&
    (path.posix.isAbsolute(itemPath) || path.win32.isAbsolute(itemPath)) && /\.strm$/i.test(itemPath);
  const resolvedStrm = strmWrapper && (source?.Protocol === 'Http' || source?.Protocol === 'Https') &&
    typeof file === 'string' && /^https?:\/\//i.test(file);
  const physicalFile = source?.Protocol === 'File' && !source.IsRemote &&
    typeof file === 'string' && (path.posix.isAbsolute(file) || path.win32.isAbsolute(file)) &&
    !/\.(?:strm|disc)$/i.test(file) &&
    (source.LocationType == null || source.LocationType === 'FileSystem') &&
    (source.Size == null || (Number.isSafeInteger(source.Size) && source.Size > 0));
  if ((!physicalFile && !resolvedStrm) || source.IsInfiniteStream || source.IsPlaceHolder ||
    (source.Type != null && source.Type !== 'Default' && source.Type !== 'Grouping') ||
    !Array.isArray(source.MediaStreams)) return null;
  const video = source.MediaStreams.find(stream => stream?.Type === 'Video' && !stream.IsExternal);
  const {Width: width, Height: height} = video || {};
  if (!Number.isSafeInteger(width) || width < 1 || !Number.isSafeInteger(height) || height < 1) return null;
  const profile = RESOLUTION_PROFILES.find(({maxWidth, maxHeight}) => width <= maxWidth && height <= maxHeight);
  return profile ? `${profile.label}p` : null;
}

function coversSeason(ranges, expectedEpisodes) {
  let through = 0;
  for (const [first, last] of ranges.sort((left, right) => left[0] - right[0])) {
    if (first > through + 1) return false;
    through = Math.max(through, last);
    if (through >= expectedEpisodes) return true;
  }
  return false;
}

function embyEpisodeNumbers(criteria, items) {
  if (!criteria || !validSeason(criteria) || !validQualities(criteria.qualities) || !Array.isArray(items)) return [];
  const series = matchingSeries(criteria.tmdbId, items);
  if (!series) return [];
  const qualitiesByEpisode = new Map();
  for (const item of items) {
    if (item?.Type !== 'Episode' || item.SeriesId !== series.Id ||
      item.ParentIndexNumber !== criteria.seasonNumber ||
      (item.LocationType != null && item.LocationType !== 'FileSystem') ||
      item.IsPlaceHolder || item.IsMissing ||
      !Array.isArray(item.MediaSources)) continue;
    const first = item.IndexNumber;
    const last = item.IndexNumberEnd ?? first;
    if (!Number.isSafeInteger(first) || first < 0 || !Number.isSafeInteger(last) || last < first) continue;
    const qualities = new Set(item.MediaSources.map(source => sourceQuality(source, item)).filter(Boolean));
    for (let number = first; number <= last; number++) {
      const current = qualitiesByEpisode.get(number) || new Set();
      for (const quality of qualities) current.add(quality);
      qualitiesByEpisode.set(number, current);
    }
  }
  return [...qualitiesByEpisode.entries()]
    .filter(([, qualities]) => criteria.qualities.every(quality => qualities.has(quality)))
    .map(([number]) => number)
    .sort((a, b) => a - b);
}

// items contains the Emby Series record and its Episode records. Episode provider IDs
// identify episodes, so only the parent Series can establish the TMDB series identity.
function isEmbySeasonComplete(criteria, items) {
  if (!criteria || !validSeason(criteria) || !validQualities(criteria.qualities) ||
    !Number.isSafeInteger(criteria.expectedEpisodes) || criteria.expectedEpisodes < 1 ||
    !Array.isArray(items)) return false;
  const series = matchingSeries(criteria.tmdbId, items);
  if (!series) return false;
  const ranges = new Map(criteria.qualities.map(quality => [quality, []]));
  for (const item of items) {
    if (item?.Type !== 'Episode' || item.SeriesId !== series.Id ||
      item.ParentIndexNumber !== criteria.seasonNumber ||
      (item.LocationType != null && item.LocationType !== 'FileSystem') ||
      item.IsPlaceHolder || item.IsMissing || !Array.isArray(item.MediaSources)) continue;
    const first = item.IndexNumber;
    const last = item.IndexNumberEnd ?? first;
    if (!Number.isSafeInteger(first) || first < 1 ||
      !Number.isSafeInteger(last) || last < first || last > criteria.expectedEpisodes) continue;
    for (const source of item.MediaSources) {
      ranges.get(sourceQuality(source, item))?.push([first, last]);
    }
  }
  return criteria.qualities.every(quality => coversSeason(ranges.get(quality), criteria.expectedEpisodes));
}

module.exports = {embyEpisodeNumbers, isEmbySeasonComplete, matchingSeries, validQualities, validSeason};
