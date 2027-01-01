const {readFileSync} = require('node:fs');
const {createRequire} = require('node:module');
const {resolve} = require('node:path');
const fromFollow = createRequire(resolve('package.json'));
const {loadConfig} = fromFollow('./src/config');
const {adapters} = fromFollow('./src/sites/registry');
const {createLandingReader} = fromFollow('./src/browser/landing-reader');
const {ReaderFailure} = fromFollow('./src/browser/session-manager');
const {browserEnvironment} = fromFollow('./src/browser/runtime-env');

async function run(cases) {
  if (!Array.isArray(cases) || !cases.length) throw new Error('Expected a non-empty array of Follow sources');
  const bySite = new Map();
  for (const sample of cases) {
    if (!adapters.has(sample?.siteId) || bySite.has(sample.siteId)) {
      throw new Error('Expected one sample per known site');
    }
    bySite.set(sample.siteId, sample);
  }

  const config = loadConfig();
  const sites = new Map([...adapters].map(([id, adapter]) => [id, {...adapter,
    async readArticle(page, selection) {
      const root = await adapter.readArticle(page, selection, {allowThanks: false});
      if (!root || await root.count() !== 1) throw new ReaderFailure('article_section_not_found');
      if (adapter.lockSelector && await root.evaluate((el, selector) =>
        el.matches(selector) || Boolean(el.querySelector(selector)), adapter.lockSelector)) {
        throw new ReaderFailure('article_locked');
      }
      return root;
    }
  }]));
  const logger = {debug() {}, info() {}, warn() {}, error() {}};
  const reader = createLandingReader({...config.browser, sites, attempts: 1, logger,
    credentialsFile: config.sites.credentialsFile,
    environment: browserEnvironment({runtimeDir: config.browser.runtimeDir, arch: process.arch,
      baseEnv: config.browser.environment})});
  const summary = {passed: 0, failed: 0, skipped: 0};
  for (const siteId of sites.keys()) {
    const sample = bySite.get(siteId);
    if (!sample) {
      summary.skipped++;
      console.log(JSON.stringify({siteId, status: 'skipped', code: 'sample_missing'}));
      continue;
    }
    const result = await reader.readLanding(sample);
    const passed = Array.isArray(result.links) && result.links.length > 0;
    summary[passed ? 'passed' : 'failed']++;
    console.log(JSON.stringify(passed
      ? {siteId, status: 'passed', links: result.links.length}
      : {siteId, status: 'failed', code: result.code, stage: result.diagnostic?.stage,
        httpStatus: result.diagnostic?.httpStatus}));
  }
  console.log(JSON.stringify({summary}));
  return summary.failed ? 1 : summary.skipped ? 2 : 0;
}

if (require.main === module && process.argv[1] !== '-') {
  Promise.resolve().then(() => {
    if (process.argv.length !== 3) throw new Error('Usage: npm run smoke:scrapers -- <samples.json>');
    return run(JSON.parse(readFileSync(process.argv[2], 'utf8')));
  }).then(code => { process.exitCode = code; }).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
module.exports = {run};
