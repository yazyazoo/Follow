const assert = require('node:assert/strict');
const {setImmediate: yieldTurn} = require('node:timers/promises');
const test = require('node:test');
const {createApp} = require('../src/app');
const {createScraperTests, probeSite} = require('../src/application/scraper-tests');

test('scraper smoke suppresses thanks and returns only a link count', async () => {
  const input = {siteId: 'oltreilparadiso'};
  const root = {count: async () => 1,
    evaluate: async () => ['https://archive.example/sample.rar']};
  const adapter = {async readArticle(_page, _selection, options) {
    assert.deepEqual(options, {allowThanks: false});
    return root;
  }};
  const result = await probeSite(input, adapter, {}, options => ({
    async readLanding(source) {
      assert.equal(options.attempts, 1);
      assert.equal(await options.sites.get(source.siteId).readArticle({}, {}), root);
      return {links: ['https://archive.example/sample.rar']};
    }
  }));
  assert.deepEqual(result, {siteId: 'oltreilparadiso', status: 'passed', links: 1});
});

test('WebUI runs one protected scraper test and sends only confirmed parser evidence to Gemini', async t => {
  const calls = [];
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const samples = [
    {siteId: 'oltreilparadiso', articleUrl: 'https://oltreilparadiso.eu/example.html?private=keep-local'},
    {siteId: 'ddlitalia'}
  ];
  const scraperTests = createScraperTests({samplesFile: '/samples.json',
    gemini: {model: 'gemini-fixture', apiKey: 'fixture-key'}, readSamples: async () => JSON.stringify(samples),
    async probe({siteId}) {
      await gate;
      if (siteId === 'ddlitalia') return {siteId, status: 'failed', stage: 'login', code: 'login_required', httpStatus: 403};
      return {siteId, status: 'failed', stage: 'article_parsing', code: 'article_links_not_visible',
        evidence: {selectedLinks: 0, articleLinks: 3, containers: ['div.file-list']}};
    },
    async fetcher(url, options) {
      calls.push({url, key: options.headers['x-goog-api-key'], body: options.body});
      return Response.json({candidates: [{content: {parts: [{text: 'Suggested regression test'}]}}]});
    }
  });
  const app = createApp({config:{server:{apiToken:'api-secret', webUsername:'operator', webPassword:'web-token'}},
    repository:{}, orchestrator:{}, logger:{error() {}}, scraperTests});
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const webui = 'http://127.0.0.1:' + server.address().port + '/webui/api';
  const base = webui + '/scraper-tests';
  const auth = {authorization: 'Basic ' + Buffer.from('operator:web-token').toString('base64')};
  const headers = {...auth, 'x-requested-with': 'XMLHttpRequest'};
  const post = (suffix = '', requestHeaders = headers) => fetch(base + suffix, {method: 'POST', headers: requestHeaders});
  assert.equal((await fetch(base)).status, 401);
  assert.equal((await fetch(webui + '/scraper-tests.js')).status, 401);
  const script = await fetch(webui + '/scraper-tests.js', {headers: auth});
  assert.equal(script.status, 200);
  assert.match(script.headers.get('content-type'), /javascript/);
  assert.match(await script.text(), /open-scraper-tests/);
  assert.equal((await post('', auth)).status, 403);
  assert.equal((await post()).status, 202);
  assert.equal((await post()).status, 409);
  assert.equal((await post('/oltreilparadiso/gemini')).status, 409);
  assert.equal(calls.length, 0);
  release();
  while (scraperTests.status().running) await yieldTurn();
  const status = await (await fetch(base, {headers: auth})).json();
  assert.equal(status.results.length, 9);
  assert.equal(status.results.find(row => row.siteId === 'oltreilparadiso').canSendToGemini, true);
  assert.equal(status.results.find(row => row.siteId === 'ddlitalia').canSendToGemini, false);
  assert.equal((await post('/ddlitalia/gemini')).status, 422);
  assert.equal(calls.length, 0);
  const response = await post('/oltreilparadiso/gemini');
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {suggestion: 'Suggested regression test'});
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-fixture:generateContent');
  assert.equal(calls[0].key, 'fixture-key');
  assert.doesNotMatch(calls[0].body, /keep-local|fixture-key|web-token/);
  const body = JSON.parse(calls[0].body);
  const diagnostic = JSON.parse(body.contents[0].parts[0].text);
  assert.deepEqual(diagnostic.evidence, {selectedLinks: 0, articleLinks: 3, containers: ['div.file-list']});
});
