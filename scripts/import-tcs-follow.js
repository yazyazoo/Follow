const {Pool} = require('pg');
const {createDatabase} = require('../src/db');
const {importTcsFollowRows} = require('../src/import-tcs-follow');

function required(name) {
  const value = process.env[name];
  if (typeof value !== 'string' || !value.trim()) throw new Error(`missing_${name}`);
  return value.trim();
}

async function main() {
  const sourceUrl = required('SOURCE_DATABASE_URL');
  const targetUrl = required('DATABASE_URL');
  if (sourceUrl === targetUrl) throw new Error('source_matches_target');
  const source = new Pool({connectionString: sourceUrl, max: 1});
  const target = createDatabase({url: targetUrl});
  try {
    const {rows} = await source.query(`
      SELECT id, root_workflow_id, workflow_id, run_number, rar_links, registration,
        tmdb_id, season_number, follow_enabled, status, next_landing_check_at,
        last_landing_check_at, last_error, started_at, created_at, last_jw_check_at,
        next_jw_check_at, pending_episodes, expected_episode_count, episode_schedule
      FROM follow_runs ORDER BY id
    `);
    const result = await importTcsFollowRows({db: target, rows, cutoverAt: new Date()});
    process.stdout.write(`${JSON.stringify(result)}\n`);
  } finally {
    await Promise.allSettled([source.end(), target.close()]);
  }
}

main().catch(error => {
  process.stderr.write(`follow_import_failed:${error.code || error.message || 'unknown'}\n`);
  process.exitCode = 1;
});
