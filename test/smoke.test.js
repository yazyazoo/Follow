const assert = require('node:assert/strict');
const test = require('node:test');
const {createApp} = require('../src/app');

test('smoke serves the authenticated API and WebUI from one app', async () => {
  const repository = {async listRoots() { return []; }, async listRuns() { return []; }};
  const app = createApp({config: {server: {apiToken: 'api', webUsername: 'operator', webPassword: 'token'}},
    repository, orchestrator: {}, logger: {error() {}}});
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const api = await fetch(`${base}/api/follow/follows`, {headers: {authorization: 'Bearer api'}});
    assert.equal(api.status, 200);
    assert.deepEqual(await api.json(), []);
    const web = await fetch(`${base}/`, {headers: {authorization:
      `Basic ${Buffer.from('operator:token').toString('base64')}`}});
    assert.equal(web.status, 200);
    assert.match(await web.text(), /<title>Follow<\/title>/);
  } finally { await new Promise(resolve => server.close(resolve)); }
});
