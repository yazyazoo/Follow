const assert = require('node:assert/strict');
const test = require('node:test');

const {createSourceScanner} = require('../src/application/source-scanner');

function root() {
  return {rootWorkflowId: 'root-1', registration: {selectedQualities: ['1080p', '2160p'],
    hosts: ['archive.example'], versions: [
      {sourceVariantKey: 'show:1080', siteId: 'source', quality: '1080p', packageName: 'Show 1080p',
        articleUrl: 'https://source.example/show', landingUrl: 'https://source.example/show',
        deliveryPath: {type: 'direct', lastUnlockedUrl: 'https://source.example/show'}},
      {sourceVariantKey: 'show:2160', siteId: 'source', quality: '2160p', packageName: 'Show 2160p',
        articleUrl: 'https://source.example/show-4k', landingUrl: 'https://source.example/show-4k',
        deliveryPath: {type: 'direct', lastUnlockedUrl: 'https://source.example/show-4k'}}
    ]}};
}

test('subtracts consumed links and returns one complete group per selected quality', async () => {
  const readings = [
    {links: ['https://archive.example/old.rar', 'https://archive.example/new-a.rar']},
    {links: ['https://archive.example/new-b.rar']}
  ];
  const scanner = createSourceScanner({
    repository: {async listConsumedLinks() { return ['https://archive.example/old.rar']; }},
    reader: {async readLanding() { return readings.shift(); }}, logger: {info() {}, warn() {}}
  });
  assert.deepEqual(await scanner.scanSources(root()), [
    {name: 'Show 1080p', quality: '1080p', links: ['https://archive.example/new-a.rar']},
    {name: 'Show 2160p', quality: '2160p', links: ['https://archive.example/new-b.rar']}
  ]);
});

test('returns null when any selected quality has no new links', async () => {
  const readings = [{links: ['https://archive.example/old.rar']},
    {links: ['https://archive.example/new-b.rar']}];
  const scanner = createSourceScanner({
    repository: {async listConsumedLinks() { return ['https://archive.example/old.rar']; }},
    reader: {async readLanding() { return readings.shift(); }}, logger: {info() {}, warn() {}}
  });
  assert.equal(await scanner.scanSources(root()), null);
});

test('reports browser diagnostics with the actual attempt count', async () => {
  const scanner = createSourceScanner({
    repository: {async listConsumedLinks() { return []; }},
    reader: {async readLanding() { return {status: 'manual_action_required', code: 'landing_unavailable',
      attempts: 2, diagnostic: {stage: 'launch', code: 'PROFILE_IN_USE'}}; }},
    logger: {info() {}, warn() {}}
  });
  await assert.rejects(scanner.scanSources({...root(), registration: {...root().registration,
    selectedQualities: ['1080p'], versions: [root().registration.versions[0]]}}), error => {
    assert.equal(error.phase, 'landing');
    assert.equal(error.detail, 'landing_unavailable');
    assert.equal(error.context.attempts, 2);
    assert.equal(error.context.diagnostic.code, 'PROFILE_IN_USE');
    return true;
  });
});
