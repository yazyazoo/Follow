const assert = require('node:assert/strict');
const test = require('node:test');

const {startServer} = require('../src/server');
const {createApp} = require('../src/app');
const {createOperatorApp, SNAPSHOT_PATH} = require('../src/api/snapshot');

test('shutdown stops scheduling, closes HTTP and then closes the database', async () => {
  const events = [];
  const runtime = await startServer({config: {server: {enabled: true, host: '127.0.0.1', port: 0},
    scheduler: {enabled: false}}, app: {listen(port, host, callback) { events.push(['listen', port, host]);
      const server = {close(done) { events.push('http-close'); done(); }}; setImmediate(callback); return server; }},
    scheduler: {start(options) { events.push(['scheduler-start', options]); }, stop() { events.push('scheduler-stop'); }},
    database: {async close() { events.push('db-close'); }}, logger: {info() {}, error() {}}});
  assert.equal(typeof runtime.logger.error, 'function');
  await runtime.close();
  assert.deepEqual(events, [['listen', 0, '127.0.0.1'], ['scheduler-start', {automationEnabled: false}], 'scheduler-stop',
    'http-close', 'db-close']);
});

test('maintenance leaves reads available and makes snapshot import private and operator-only', async t => {
  const config = {server: {enabled: true, host: '0.0.0.0', port: 0, operatorPort: 0,
    apiToken: 'api', webUsername: 'operator', webPassword: 'local-token', maintenance: true},
  scheduler: {enabled: true}};
  const logger = {info() {}, error() {}};
  const writes = [];
  const scheduler = {start() { assert.fail('scheduler started during maintenance'); }, stop() {}};
  const repository = {listRoots: async () => [], register: async () => writes.push('register'),
    purge: async () => writes.push('purge')};
  const orchestrator = {async checkEmby() { writes.push('emby'); }};
  const app = createApp({config, repository, orchestrator, logger, importLegacy: async () => writes.push('legacy')});
  const history = {
    exportSnapshot: async () => '{"schemaVersion":1,"nextId":"1","rows":[]}',
    importSnapshot: async () => { writes.push('snapshot'); return {rows: 0, roots: 0, children: 0}; }
  };
  const operatorApp = createOperatorApp({server: config.server, history, logger});
  const runtime = await startServer({config, app, operatorApp, scheduler, database: {async close() {}}, logger});
  t.after(() => runtime.close());
  assert.equal(runtime.operatorServer.address().address, '127.0.0.1');
  const local = 'http://127.0.0.1:' + runtime.server.address().port;
  const operator = 'http://127.0.0.1:' + runtime.operatorServer.address().port + SNAPSHOT_PATH;
  const bearer = {authorization: 'Bearer api'};
  const basic = {authorization: 'Basic ' + Buffer.from('operator:local-token').toString('base64')};
  const mutation = {...basic, 'x-requested-with': 'XMLHttpRequest', 'content-type': 'application/json'};

  assert.equal((await fetch(local + '/api/follow/follows', {headers: bearer})).status, 200);
  assert.equal((await fetch(local + '/webui/api/follows', {headers: basic})).status, 200);
  for (const [path, method, headers] of [
    ['/api/follow/follows', 'POST', bearer],
    ['/api/follow/follows/root', 'DELETE', bearer],
    ['/webui/api/follows/root', 'DELETE', mutation],
    ['/webui/api/follows/root/check-emby', 'POST', mutation],
    ['/webui/api/imports/legacy-follows', 'POST', mutation],
    ['/webui/api/follows/root/runs/run-2/expected-episodes', 'PATCH', mutation]
  ]) {
    const response = await fetch(local + path, {method, headers});
    assert.equal(response.status, 503, path);
    assert.deepEqual(await response.json(), {error: 'follow_maintenance'});
  }
  for (const method of ['GET', 'POST']) {
    assert.equal((await fetch(local + SNAPSHOT_PATH, {method, headers: mutation})).status, 404);
    assert.equal((await fetch(operator, {method, headers: bearer})).status, 401);
  }
  assert.equal((await fetch(operator, {headers: basic})).status, 200);
  assert.equal((await fetch(operator, {method: 'POST', headers: basic})).status, 403);
  const nonJson = await fetch(operator, {method: 'POST', headers: {...mutation, 'content-type': 'text/plain'}, body: '{}'});
  assert.equal(nonJson.status, 415);
  assert.equal((await fetch(operator, {method: 'POST', headers: mutation, body: '{}'})).status, 201);
  assert.deepEqual(writes, ['snapshot']);

  const normalApp = createOperatorApp({server: {...config.server, maintenance: false}, history, logger});
  const normal = normalApp.listen(0, '127.0.0.1');
  await new Promise(resolve => normal.once('listening', resolve));
  t.after(() => new Promise(resolve => normal.close(resolve)));
  const normalUrl = 'http://127.0.0.1:' + normal.address().port + SNAPSHOT_PATH;
  assert.equal((await fetch(normalUrl, {headers: basic})).status, 200);
  const denied = await fetch(normalUrl, {method: 'POST', headers: mutation, body: '{}'});
  assert.equal(denied.status, 409);
  assert.deepEqual(await denied.json(), {error: 'follow_maintenance_required'});
  assert.deepEqual(writes, ['snapshot']);
});
