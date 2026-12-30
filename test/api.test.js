const assert = require('node:assert/strict');
const test = require('node:test');
const {registrationPayload: payload} = require('./fixtures');

const {createApp} = require('../src/app');

async function serve(overrides = {}) {
  const root = {rootWorkflowId: '8247698', followEnabled: true, status: 'waiting_emby', lastError: null};
  const repository = {async register() { return {created: true, root}; }, async getRoot() { return root; },
    async setEnabled() { return root; }, async purge() { return 1; }, ...overrides.repository};
  const orchestrator = {async checkSites() { return 'waiting'; }, async checkEmby() { return 'waiting'; },
    async updateCalendar() { return 'updated'; }, async resume(id, state) { return state; },
    ...overrides.orchestrator};
  const app = createApp({config: {server: {apiToken: 'api-secret', webUsername: 'operator',
    webPassword: 'web-token'}}, repository, orchestrator, logger: {error() {}}});
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  return {base, close: () => new Promise(resolve => server.close(resolve))};
}

test('protects the API and returns the exact 201 registration state', async () => {
  const fixture = await serve();
  try {
    assert.equal((await fetch(`${fixture.base}/api/follow/follows`)).status, 401);
    const response = await fetch(`${fixture.base}/api/follow/follows`, {method: 'POST',
      headers: {authorization: 'Bearer api-secret', 'content-type': 'application/json'},
      body: JSON.stringify(payload())});
    assert.equal(response.status, 201);
    assert.deepEqual(await response.json(), {rootWorkflowId: '8247698', created: true,
      followEnabled: true, status: 'waiting_emby', lastError: null});
  } finally { await fixture.close(); }
});

test('accepts first-run registration on the Oltre il Paradiso aliases', async t => {
  const registered = [];
  const fixture = await serve({repository: {async register(input) {
    registered.push(input.registration.versions[0]);
    return {created: true, root: {...input, followEnabled: true, status: 'waiting_emby'}};
  }}});
  t.after(fixture.close);
  const aliases = ['https://oltreilparadiso.link', 'https://oltreilparadiso.fans',
    'https://oltreilparadiso.foo', 'https://oltreilparadiso.eu'];
  for (const origin of aliases) {
    const articleUrl = origin + '/example.html';
    const body = payload();
    body.versions[0] = {...body.versions[0], siteId: 'oltreilparadiso',
      sourceVariantKey: 'example:1080p', articleUrl, landingUrl: articleUrl,
      deliveryPath: {type: 'direct', entryUrl: articleUrl, lastUnlockedUrl: articleUrl}};
    const response = await fetch(fixture.base + '/api/follow/follows', {method: 'POST',
      headers: {authorization: 'Bearer api-secret', 'content-type': 'application/json'}, body: JSON.stringify(body)});
    assert.equal(response.status, 201);
    assert.equal((await response.json()).created, true);
  }
  assert.deepEqual(registered.map(({articleUrl, landingUrl}) => [articleUrl, landingUrl]),
    aliases.map(origin => [origin + '/example.html', origin + '/example.html']));
});

test('returns 409 when a manual action finds the root busy', async () => {
  const fixture = await serve({orchestrator: {async checkSites() { return 'busy'; }}});
  try {
    const response = await fetch(`${fixture.base}/api/follow/follows/8247698/check-sites`, {method: 'POST',
      headers: {authorization: 'Bearer api-secret'}});
    assert.equal(response.status, 409);
    assert.deepEqual(await response.json(), {error: 'follow_busy'});
  } finally { await fixture.close(); }
});

test('rejects invalid resume state and mutations while the root is busy', async () => {
  const fixture = await serve({orchestrator: {isBusy() { return true; }}});
  try {
    const invalid = await fetch(`${fixture.base}/api/follow/follows/8247698/resume`, {method: 'POST',
      headers: {authorization: 'Bearer api-secret', 'content-type': 'application/json'},
      body: JSON.stringify({state: 'automatic'})});
    assert.equal(invalid.status, 400);
    const busy = await fetch(`${fixture.base}/api/follow/follows/8247698`, {method: 'PATCH',
      headers: {authorization: 'Bearer api-secret', 'content-type': 'application/json'},
      body: JSON.stringify({follow_enabled: false})});
    assert.equal(busy.status, 409);
    assert.deepEqual(await busy.json(), {error: 'follow_busy'});
  } finally { await fixture.close(); }
});

test('rejects malformed and oversized JSON with sanitized errors', async () => {
  const fixture = await serve();
  try {
    const malformed = await fetch(`${fixture.base}/api/follow/follows`, {method: 'POST',
      headers: {authorization: 'Bearer api-secret', 'content-type': 'application/json'}, body: '{secret'});
    assert.equal(malformed.status, 400);
    assert.deepEqual(await malformed.json(), {error: 'invalid_request'});
    const oversized = await fetch(`${fixture.base}/api/follow/follows`, {method: 'POST',
      headers: {authorization: 'Bearer api-secret', 'content-type': 'application/json'},
      body: JSON.stringify({value: 'x'.repeat(257 * 1024)})});
    assert.equal(oversized.status, 413);
    assert.deepEqual(await oversized.json(), {error: 'payload_too_large'});
  } finally { await fixture.close(); }
});
