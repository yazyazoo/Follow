class TmdbClient {
  constructor({baseUrl, token, timeoutMs, fetcher = fetch}) {
    this.baseUrl = baseUrl;
    this.token = token;
    this.timeoutMs = timeoutMs;
    this.fetcher = fetcher;
  }

  async getSeasonEpisodeCount({tmdbId, seasonNumber}) {
    const url = new URL(`/3/tv/${tmdbId}/season/${seasonNumber}`, this.baseUrl);
    url.searchParams.set('api_key', this.token);
    let response;
    try {
      response = await this.fetcher(url, {headers: {},
        signal: AbortSignal.timeout(this.timeoutMs)});
    } catch {
      throw new Error('tmdb_unavailable');
    }
    if (!response.ok) throw new Error('tmdb_unavailable');
    const body = await response.json().catch(() => null);
    if (!Array.isArray(body?.episodes) || body.episodes.length < 1
      || body.episodes.some(item => !Number.isSafeInteger(item?.episode_number) || item.episode_number < 0)) {
      throw new Error('tmdb_invalid_response');
    }
    return body.episodes.filter(item => item.episode_number > 0).length;
  }
}

module.exports = {TmdbClient};
