const assert = require('node:assert/strict');
const test = require('node:test');

const {startServer} = require('../src/server');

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
