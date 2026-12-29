const assert = require('node:assert/strict');
const {test} = require('node:test');
const {createDatabase} = require('../src/db');
const {createOperatorApp, SNAPSHOT_PATH} = require('../src/api/snapshot');
const {createFollowSnapshot} = require('../src/snapshot');
const {FollowRepository} = require('../src/repository');
const {normalizeRegistration} = require('../src/api/registration');
const {registrationPayload} = require('./fixtures');
const {databaseUrl, resetDatabase} = require('./postgres-helper');

test('exports and imports the exact Follow history through the operator listener', async t => {
  await resetDatabase();
  const db = createDatabase({url: databaseUrl});
  const history = createFollowSnapshot({db});
  const server = {webUsername: 'operator', webPassword: 'local-token', maintenance: true};
  const app = createOperatorApp({server, history, logger: {error() {}}});
  const listener = app.listen(0, '127.0.0.1');
  await new Promise(resolve => listener.once('listening', resolve));
  t.after(async () => {
    await new Promise((resolve, reject) => listener.close(error => error ? reject(error) : resolve()));
    await db.close();
  });
  const url = 'http://127.0.0.1:' + listener.address().port + SNAPSHOT_PATH;
  const auth = {authorization: 'Basic ' + Buffer.from('operator:local-token').toString('base64')};
  const get = () => fetch(url, {headers: auth});
  const post = (body, extra = {}) => fetch(url, {method: 'POST', headers: {...auth,
    'content-type': 'application/json', 'x-requested-with': 'XMLHttpRequest', ...extra}, body});

  await db.query(`
    INSERT INTO follow_runs (id,root_workflow_id,workflow_id,run_number,rar_links,registration,
      tmdb_id,season_number,follow_enabled,status,next_emby_check_at,emby_baseline,
      emby_coverage,expected_run_episodes,episode_schedule,started_at,created_at,site_wait_days,site_check_from_at)
    OVERRIDING SYSTEM VALUE VALUES (9007199254740993,'root-native','root-native',1,
      '["https://files.example/initial.rar"]','{"title":"Test","metadata":9007199254740999}',
      42,2,TRUE,'waiting_emby','2026-12-27T15:00:00.654321+01','{"episodes":[1]}',
      '{"episodes":[1,2]}','[2,3]','[{"episodeNumber":3,"date":"2026-12-28"}]',
      '2026-12-27T14:00:00.123456+01','2026-12-27T13:02:00.234567Z',6.5,'2026-12-28T18:00:00.654321Z')
  `);
  await db.query(`
    INSERT INTO follow_runs (id,root_workflow_id,workflow_id,run_number,rar_links,started_at,created_at)
    OVERRIDING SYSTEM VALUE VALUES (9007199254740995,'root-native','child-native',2,
      '["https://files.example/child.rar"]','2026-12-27T14:05:00.999999Z','2026-12-27T14:07:00.456123Z')
  `);
  await db.query('ALTER SEQUENCE follow_runs_id_seq RESTART WITH 9007199254741002');

  const source = await get();
  assert.equal(source.status, 200);
  assert.equal(source.headers.get('cache-control'), 'no-store');
  const body = await source.text();
  const exported = JSON.parse(body);
  assert.equal(exported.schemaVersion, 1);
  assert.equal(exported.nextId, '9007199254741002');
  assert.deepEqual(exported.rows.map(row => row.id), ['9007199254740993', '9007199254740995']);
  assert.deepEqual(exported.rows[0].expected_run_episodes, [2, 3]);
  assert.equal(exported.rows[0].site_wait_days, 6.5);
  assert.equal(exported.rows[0].site_check_from_at, '2026-12-28T18:00:00.654321+00:00');
  assert.match(body, /"metadata": 9007199254740999/);
  assert.match(body, /2026-12-27T13:00:00\.123456\+00:00/);
  assert.match(body, /2026-12-27T14:00:00\.654321\+00:00/);

  await resetDatabase();
  const invalid = await post(body.replace('"status": "waiting_emby"', '"status": "invalid"'));
  assert.equal(invalid.status, 400);
  assert.deepEqual(await invalid.json(), {error: 'invalid_follow_snapshot'});
  const empty = await (await get()).json();
  assert.equal(empty.nextId, '1');
  assert.deepEqual(empty.rows, []);

  const attempts = await Promise.all([post(body), post(body)]);
  assert.deepEqual(attempts.map(response => response.status).sort(), [201, 409]);
  assert.deepEqual(await attempts.find(response => response.status === 201).json(), {rows: 2, roots: 1, children: 1});
  assert.deepEqual(await attempts.find(response => response.status === 409).json(), {error: 'follow_snapshot_target_not_empty'});
  assert.equal(await (await get()).text(), body);

  const repository = new FollowRepository({db, embyCheckIntervalMinutes: 5});
  const next = await repository.register(normalizeRegistration(registrationPayload()));
  assert.equal(next.root.id, exported.nextId);
  await resetDatabase();
  const previousFormat = body.replace(/"site_check_from_at": (?:null|"[^"]+"), /g, '');
  assert.equal(Object.hasOwn(JSON.parse(previousFormat).rows[0], 'site_check_from_at'), false);
  assert.equal((await post(previousFormat)).status, 201);
  assert.equal((await (await get()).json()).rows[0].site_check_from_at, null);
});
