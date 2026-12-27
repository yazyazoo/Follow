const {Pool} = require('pg');

function required(name) {
  const value = process.env[name];
  if (typeof value !== 'string' || !value.trim()) throw new Error(`missing_${name}`);
  return value.trim();
}

async function main() {
  const target = new URL(required('FOLLOW_API_URL'));
  const localHttp = target.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(target.hostname);
  if (!(target.protocol === 'https:' || localHttp) || target.username || target.password
    || target.pathname !== '/' || target.search || target.hash) throw new Error('invalid_follow_api_url');
  const authorization = 'Basic ' + Buffer.from(required('FOLLOW_WEB_USERNAME') + ':' + required('FOLLOW_WEB_PASSWORD')).toString('base64');
  const source = new Pool({connectionString: required('SOURCE_DATABASE_URL'), max: 1,
    options: '-c default_transaction_read_only=on'});
  try {
    const {rows} = await source.query(`
      SELECT id, root_workflow_id, workflow_id, run_number, rar_links, registration,
        tmdb_id, season_number, follow_enabled, status, next_landing_check_at,
        last_landing_check_at, last_error, started_at, created_at, last_jw_check_at,
        next_jw_check_at, pending_episodes, expected_episode_count, episode_schedule
      FROM follow_runs ORDER BY id
    `);
    const response = await fetch(new URL('/webui/api/imports/legacy-follows', target), {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(60_000),
      headers: {authorization, 'content-type': 'application/json', 'x-requested-with': 'XMLHttpRequest'},
      body: JSON.stringify({rows})
    });
    const result = await response.json().catch(() => null);
    if (response.status !== 201) {
      const code = /^follow_import_[a-z_]+$/.test(result?.error) ? result.error : 'http_' + response.status;
      throw new Error(code);
    }
    if (!Number.isSafeInteger(result?.rows) || !Number.isSafeInteger(result.roots)
      || !Number.isSafeInteger(result.children)) throw new Error('invalid_follow_api_response');
    process.stdout.write(`${JSON.stringify(result)}\n`);
  } finally {
    await source.end();
  }
}

main().catch(error => {
  process.stderr.write(`follow_import_failed:${error.code || error.message || 'unknown'}\n`);
  process.exitCode = 1;
});
