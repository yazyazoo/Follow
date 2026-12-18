const assert = require('node:assert/strict');
const test = require('node:test');

test('logger writes enabled levels as structured records', () => {
  const written = [];
  const {createLogger} = require('../src/logging');
  const logger = createLogger({
    level: 'info',
    output: line => written.push(JSON.parse(line)),
    now: () => '2026-12-18T16:00:00.000Z'
  });

  logger.debug('hidden', {attempt: 1});
  logger.info('scan_started', {site: 'hditaliabits'});
  logger.warn('retry', {attempt: 2});

  assert.deepEqual(written, [
    {at: '2026-12-18T16:00:00.000Z', level: 'info', message: 'scan_started', context: {site: 'hditaliabits'}},
    {at: '2026-12-18T16:00:00.000Z', level: 'warn', message: 'retry', context: {attempt: 2}}
  ]);
});

test('logger redacts secret fields, URL userinfo, sensitive query values and bearer tokens', () => {
  const written = [];
  const {createLogger} = require('../src/logging');
  const logger = createLogger({level: 'debug', output: line => written.push(line)});

  logger.error('request_failed', {
    password: 'plain-password',
    nested: {apiToken: 'plain-token', cookie: 'plain-cookie'},
    url: 'https://user:pass@example.test/path?token=query-token&safe=visible',
    authorizationHeader: 'Bearer header-token'
  });

  const line = written[0];
  for (const secret of ['plain-password', 'plain-token', 'plain-cookie', 'query-token', 'header-token']) {
    assert.doesNotMatch(line, new RegExp(secret));
  }
  assert.doesNotMatch(line, /user:pass@/);
  assert.match(line, /visible/);
  assert.match(line, /\[REDACTED\]/);
});

test('logger rejects unsupported levels', () => {
  const {createLogger} = require('../src/logging');
  assert.throws(() => createLogger({level: 'trace'}), /follow_log_level_invalid/);
});
