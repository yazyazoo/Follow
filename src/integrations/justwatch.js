const SEARCH_QUERY = `query FollowSearchShows($country: Country!, $language: Language!, $searchQuery: String!) {
  popularTitles(country: $country, filter: {searchQuery: $searchQuery, objectTypes: [SHOW]}, first: 10) {
    edges { node { id objectType content(country: $country, language: $language) { externalIds { tmdbId } } } }
  }
}`;

const SEASONS_QUERY = `query FollowShowSeasons($country: Country!, $language: Language!, $nodeId: ID!) {
  node(id: $nodeId) { ... on Show { seasons(sortDirection: ASC) {
    id content(country: $country, language: $language) { seasonNumber }
  } } }
}`;

const EPISODES_QUERY = `query FollowSeasonEpisodes($country: Country!, $language: Language!, $nodeId: ID!) {
  node(id: $nodeId) { ... on Season { episodes(sortDirection: ASC) {
    content(country: $country, language: $language) { episodeNumber originalReleaseDate }
    offers(country: $country, platform: WEB, filter: {bestOnly: false}) { id }
  } } }
}`;

class JustWatchClient {
  constructor({baseUrl, timeoutMs, throttleMs, fetcher = fetch,
    sleep = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds))}) {
    this.url = new URL('/graphql', baseUrl).href;
    this.timeoutMs = timeoutMs;
    this.throttleMs = throttleMs;
    this.fetcher = fetcher;
    this.sleep = sleep;
    this.requests = 0;
  }

  async request(operationName, query, variables) {
    if (this.requests > 0) await this.sleep(this.throttleMs);
    this.requests++;
    let response;
    try {
      response = await this.fetcher(this.url, {
        method: 'POST',
        headers: {accept: 'application/json', 'content-type': 'application/json',
          'app-version': '3.8.0-web-web', referer: 'https://www.justwatch.com/'},
        body: JSON.stringify({operationName, query, variables}),
        signal: AbortSignal.timeout(this.timeoutMs)
      });
    } catch {
      throw new Error('justwatch_unavailable');
    }
    if (!response.ok) throw new Error('justwatch_unavailable');
    const body = await response.json().catch(() => null);
    if (!body?.data || body.errors) throw new Error('justwatch_invalid_response');
    return body.data;
  }

  async getEpisodeSchedule({title, tmdbId, seasonNumber}) {
    const locale = {country: 'IT', language: 'it'};
    const search = await this.request('FollowSearchShows', SEARCH_QUERY, {...locale, searchQuery: title});
    const show = search?.popularTitles?.edges?.map(edge => edge?.node)
      .find(node => node?.objectType === 'SHOW'
        && String(node?.content?.externalIds?.tmdbId) === String(tmdbId));
    if (!show?.id) throw new Error('justwatch_show_not_found');
    const seasons = await this.request('FollowShowSeasons', SEASONS_QUERY, {...locale, nodeId: show.id});
    const season = seasons?.node?.seasons?.find(item => item?.content?.seasonNumber === seasonNumber);
    if (!season?.id) throw new Error('justwatch_season_not_found');
    const result = await this.request('FollowSeasonEpisodes', EPISODES_QUERY, {...locale, nodeId: season.id});
    const episodes = result?.node?.episodes;
    if (!Array.isArray(episodes) || episodes.some(item =>
      !Number.isSafeInteger(item?.content?.episodeNumber) || item.content.episodeNumber < 0
      || (item.content.originalReleaseDate !== null && item.content.originalReleaseDate !== undefined
        && !/^\d{4}-\d{2}-\d{2}$/.test(item.content.originalReleaseDate))
      || !Array.isArray(item.offers))) throw new Error('justwatch_invalid_response');
    return episodes.map(item => ({
      episodeNumber: item.content.episodeNumber,
      date: item.content.originalReleaseDate || null,
      available: item.offers.length > 0
    })).sort((left, right) => left.episodeNumber - right.episodeNumber);
  }
}

module.exports = {JustWatchClient};
