const {embyEpisodeNumbers, isEmbySeasonComplete} = require('../domain/emby-completion');

function criteria(root) {
  return {tmdbId: root.tmdbId, seasonNumber: root.seasonNumber,
    qualities: root.registration.selectedQualities};
}

function sameNumbers(left, right) {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function createEmbyChecker({emby, tmdb}) {
  async function coverage(root) {
    const items = await emby.getSeasonItems(criteria(root));
    return {items, coverage: {episodes: embyEpisodeNumbers(criteria(root), items)}};
  }
  return {
    async captureCoverage(root) { return (await coverage(root)).coverage; },
    async checkEmby(root) {
      if (!root.embyBaseline && !root.expectedRunEpisodes) {
        return {state: 'active', coverage: null, legacy: true};
      }
      const current = await coverage(root);
      const totalEpisodes = await tmdb.getSeasonEpisodeCount(root);
      if (isEmbySeasonComplete({...criteria(root), expectedEpisodes: totalEpisodes}, current.items)) {
        return {state: 'completed', coverage: current.coverage, totalEpisodes};
      }
      if (Array.isArray(root.expectedRunEpisodes)) {
        const present = new Set(current.coverage.episodes);
        return root.expectedRunEpisodes.every(number => present.has(number))
          ? {state: 'active', coverage: current.coverage}
          : {state: 'waiting', coverage: current.coverage};
      }
      const baseline = Array.isArray(root.embyBaseline?.episodes) ? root.embyBaseline.episodes : [];
      return sameNumbers(current.coverage.episodes, baseline)
        ? {state: 'waiting', coverage: current.coverage}
        : {state: 'active', coverage: current.coverage};
    }
  };
}

module.exports = {createEmbyChecker};
