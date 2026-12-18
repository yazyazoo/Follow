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
