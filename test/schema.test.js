const assert = require('node:assert/strict');
const {after, before, test} = require('node:test');
const {Pool} = require('pg');
const {databaseUrl, resetDatabase} = require('./postgres-helper');

let pool;

before(async () => {
  await resetDatabase();
  pool = new Pool({connectionString: databaseUrl});
});

after(async () => pool?.end());

test('migration creates only the consolidated follow table and migration metadata', async () => {
  const {rows} = await pool.query(`
    SELECT table_name FROM information_schema.tables
    WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
    ORDER BY table_name
  `);
  assert.deepEqual(rows.map(row => row.table_name), ['follow_runs', 'pgmigrations']);
});

test('follow_runs has root state, run history fields and no foreign keys', async () => {
  const {rows: columns} = await pool.query(`
    SELECT column_name FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'follow_runs'
    ORDER BY ordinal_position
  `);
  assert.deepEqual(columns.map(row => row.column_name), [
    'id', 'root_workflow_id', 'workflow_id', 'run_number', 'rar_links', 'registration',
    'tmdb_id', 'season_number', 'follow_enabled', 'status', 'next_site_check_at',
    'last_site_check_at', 'next_emby_check_at', 'last_emby_check_at', 'emby_baseline',
    'emby_coverage', 'expected_run_episodes', 'tmdb_episode_count', 'last_jw_check_at',
    'next_jw_check_at', 'pending_episodes', 'expected_episode_count', 'episode_schedule',
    'calendar_error', 'last_error', 'started_at', 'created_at', 'site_wait_days', 'site_check_from_at'
  ]);
  const {rows: foreignKeys} = await pool.query(`
    SELECT constraint_name FROM information_schema.table_constraints
    WHERE table_schema = 'public' AND table_name = 'follow_runs'
      AND constraint_type = 'FOREIGN KEY'
  `);
  assert.deepEqual(foreignKeys, []);
});
