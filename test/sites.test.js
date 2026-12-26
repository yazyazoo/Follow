const assert = require('node:assert/strict');
const {mkdtemp, rm, writeFile} = require('node:fs/promises');
const path = require('node:path');
const {tmpdir} = require('node:os');
const test = require('node:test');

test('registry exposes the nine extracted site adapters', () => {
  const {adapters} = require('../src/sites/registry');
  assert.deepEqual([...adapters.keys()].sort(), [
    'clubnews', 'ctrlhits', 'ddlitalia', 'hditaliabits', 'laforestaincantata',
    'lostplanet', 'mondowarezz', 'oltreilparadiso', 'titanhd'
  ]);
});

test('Foresta validates the login response before reusing a saved session', async () => {
  const adapter = require('../src/sites/laforestaincantata');
  const [origin] = adapter.origins;
  const account = {origins: [origin]};
  const page = {
    goto: async () => ({ok: () => true, status: () => 200}),
    url: () => origin + '/',
    evaluate: async fn => fn.name === 'loggedIn'
  };
  await adapter.login(page, account, origin, false);

  page.goto = async () => ({ok: () => false, status: () => 503});
  await assert.rejects(adapter.login(page, account, origin, false),
    {code: 'landing_temporarily_unavailable', httpStatus: 503});
});

test('credentials require schema, enabled compatible status, allowed origin and complete login', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'follow-sites-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  const file = path.join(dir, 'sites.json');
  await writeFile(file, JSON.stringify({schemaVersion: 1, sites: {
    fixture: {enabled: true, status: 'compatible', origins: ['https://fixture.example'],
      login: {identifier: 'operator', identifierType: 'username', password: 'secret'}}
  }}));
  const {loadCredentials, siteAccount} = require('../src/browser/credentials');
  const sites = loadCredentials(file);
  const adapter = {siteId: 'fixture', origins: ['https://fixture.example', 'https://other.example']};
  assert.deepEqual(siteAccount(sites, adapter), {
    origins: ['https://fixture.example'],
    login: {identifier: 'operator', identifierType: 'username', password: 'secret'}
  });
  sites.fixture.status = 'ready';
  assert.equal(siteAccount(sites, adapter), null);
});
