const {readFile} = require('node:fs/promises');
const {adapters} = require('../sites/registry');
const {readLinks} = require('../sites/adapter');
const {createLandingReader} = require('../browser/landing-reader');
const {ReaderFailure} = require('../browser/session-manager');
const {requestScraperSuggestion} = require('../integrations/gemini');

const quiet = {debug() {}, info() {}, warn() {}, error() {}};

async function articleEvidence(article, selectedLinks) {
  const links = await readLinks(article, null);
  if (links.length <= selectedLinks) return null;
  const containers = await article.evaluate((element, allowed) => {
    const matches = [...element.querySelectorAll('a[href]')].filter(link => allowed.includes(link.href)).slice(0, 6);
    return [...new Set(matches.map(link => {
      const parent = link.parentElement;
      const classes = [...parent.classList].filter(name => /^[a-z][a-z0-9_-]{0,39}$/i.test(name)).slice(0, 3);
      return parent.localName + classes.map(name => '.' + name).join('');
    }))];
  }, links);
  return {selectedLinks, articleLinks: links.length, containers};
}

async function probeSite(input, adapter, readerOptions, makeReader = createLandingReader) {
  let evidence;
  const readOnlyAdapter = {...adapter, async readArticle(page, selection) {
    const root = await adapter.readArticle(page, selection, {allowThanks: false});
    if (!root || await root.count() !== 1) {
      evidence = await articleEvidence(page.locator('main article'), 0);
      throw new ReaderFailure('article_section_not_found');
    }
    if (adapter.lockSelector && await root.evaluate((el, selector) =>
      el.matches(selector) || Boolean(el.querySelector(selector)), adapter.lockSelector)) {
      throw new ReaderFailure('article_locked');
    }
    const selected = await readLinks(root, adapter.lockSelector);
    if (!selected.length) evidence = await articleEvidence(root.locator('xpath=ancestor::article[1]'), 0);
    return root;
  }};
  const reader = makeReader({...readerOptions, sites: new Map([[input.siteId, readOnlyAdapter]]),
    attempts: 1, logger: quiet});
  const result = await reader.readLanding(input);
  if (result.links?.length) return {siteId: input.siteId, status: 'passed', links: result.links.length};
  const {code, diagnostic} = result;
  const parserIssue = evidence && ['article_section_not_found', 'article_links_not_visible'].includes(code);
  return {siteId: input.siteId, status: 'failed', code, stage: diagnostic?.stage,
    httpStatus: diagnostic?.httpStatus, ...(parserIssue && {evidence})};
}

function createScraperTests({samplesFile, gemini, readerOptions, fetcher = fetch,
  probe = probeSite, readSamples = readFile}) {
  const geminiConfigured = Boolean(gemini?.apiKey && gemini?.model);
  let current;
  let proposing = false;
  let stopping = false;
  let error;
  let results = [];

  async function run() {
    const cases = JSON.parse((await readSamples(samplesFile, 'utf8')).replace(/^\uFEFF/, ''));
    if (!Array.isArray(cases) || !cases.length) throw new Error('invalid_scraper_samples');
    const bySite = new Map(cases.map(sample => [sample?.siteId, sample]));
    if (bySite.size !== cases.length || [...bySite.keys()].some(id => !adapters.has(id))) {
      throw new Error('invalid_scraper_samples');
    }
    for (const [siteId, adapter] of adapters) {
      if (stopping) break;
      const sample = bySite.get(siteId);
      results.push(sample ? await probe(sample, adapter, readerOptions)
        : {siteId, status: 'skipped', code: 'sample_missing'});
    }
  }

  return {
    status() {
      return {configured: Boolean(samplesFile), running: Boolean(current), geminiConfigured, error,
        results: results.map(({evidence, ...row}) => ({...row, canSendToGemini: geminiConfigured && Boolean(evidence)}))};
    },
    start() {
      if (!samplesFile) return 'unconfigured';
      if (current || proposing || stopping) return 'busy';
      results = [];
      error = undefined;
      current = run().catch(() => { error = 'scraper_test_failed'; }).finally(() => { current = null; });
      return 'started';
    },
    stop() {
      stopping = true;
      return current;
    },
    async propose(siteId) {
      if (!geminiConfigured) return {status: 'unconfigured'};
      if (current || proposing || stopping) return {status: 'busy'};
      const row = results.find(result => result.siteId === siteId && result.evidence);
      if (!row) return {status: 'no_parser_evidence'};
      proposing = true;
      try {
        const {code, stage, evidence} = row;
        const bodySelector = adapters.get(siteId).bodySelector;
        const suggestion = await requestScraperSuggestion({gemini, fetcher,
          diagnostic: {siteId, code, stage, bodySelector, evidence}});
        return {status: 'ok', suggestion};
      } catch {
        return {status: 'upstream_error'};
      } finally {
        proposing = false;
      }
    }
  };
}

module.exports = {createScraperTests, probeSite};
