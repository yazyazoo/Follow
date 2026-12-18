const {matchingSeries, validSeason} = require('../domain/emby-completion');

function failure(code) {
  const error = new Error(code);
  error.code = code;
  return error;
}

function apiRoot(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw failure('emby_not_configured');
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw failure('emby_not_configured');
  }
  const prefix = url.pathname.replace(/\/+$/, '');
  url.pathname = /\/emby$/i.test(prefix) ? prefix + '/' : prefix + '/emby/';
  return url;
}

class EmbyClient {
  #root;
  #token;
  #fetcher;
  #timeoutMs;

  constructor({
    baseUrl,
    token,
    fetcher = fetch,
    timeoutMs
  } = {}) {
    this.#root = apiRoot(baseUrl);
    if (typeof token !== 'string' || !token.trim() || !Number.isSafeInteger(timeoutMs) ||
      timeoutMs <= 0 || timeoutMs > 2_147_483_647) throw failure('emby_not_configured');
    this.#token = token.trim();
    this.#fetcher = fetcher;
    this.#timeoutMs = timeoutMs;
  }

  async #items(resource, query, signal) {
    const url = new URL(resource, this.#root);
    url.search = new URLSearchParams(query);
    const items = [];
    let total;
    do {
      url.searchParams.set('StartIndex', String(items.length));
      let response;
      try {
        signal.throwIfAborted();
        response = await this.#fetcher(url, {
          headers: {'X-Emby-Token': this.#token, accept: 'application/json'}, redirect: 'error', signal
        });
      } catch {
        throw failure('emby_unavailable');
      }
      if (!response?.ok) throw failure('emby_unavailable');
      let page;
      try {
        page = await response.json();
      } catch {
        throw failure(signal.aborted ? 'emby_unavailable' : 'emby_invalid_response');
      }
      if (!Number.isSafeInteger(page?.TotalRecordCount) || page.TotalRecordCount < 0 ||
        (total !== undefined && total !== page.TotalRecordCount) ||
        !Array.isArray(page.Items) || page.Items.some(item => typeof item?.Id !== 'string' || !item.Id ||
          typeof item.Type !== 'string' || !item.Type) ||
        items.length + page.Items.length > page.TotalRecordCount ||
        (!page.Items.length && items.length < page.TotalRecordCount)) throw failure('emby_invalid_response');
      total = page.TotalRecordCount;
      for (const item of page.Items) items.push(item);
    } while (items.length < total);
    return items;
  }

  async getSeasonItems(criteria) {
    if (!criteria || !validSeason(criteria)) throw failure('emby_invalid_request');
    const signal = AbortSignal.timeout(this.#timeoutMs);
    const candidates = await this.#items('Items', {
      Recursive: 'true', IncludeItemTypes: 'Series', AnyProviderIdEquals: 'tmdb.' + criteria.tmdbId,
      Fields: 'ProviderIds'
    }, signal);
    const series = matchingSeries(criteria.tmdbId, candidates);
    if (!series) return [];
    const episodes = await this.#items('Shows/' + encodeURIComponent(series.Id) + '/Episodes', {
      Season: String(criteria.seasonNumber), Fields: 'MediaSources,MediaStreams,Path', IsPlaceHolder: 'false'
    }, signal);
    return [series, ...episodes];
  }
}

module.exports = {EmbyClient};
