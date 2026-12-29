const SNAPSHOT_VERSION = 1;
const MAX_BIGINT = 9223372036854775807n;
const COLUMNS = [
  'id', 'root_workflow_id', 'workflow_id', 'run_number', 'rar_links', 'registration',
  'tmdb_id', 'season_number', 'follow_enabled', 'status', 'next_site_check_at',
  'last_site_check_at', 'next_emby_check_at', 'last_emby_check_at', 'emby_baseline',
  'emby_coverage', 'expected_run_episodes', 'tmdb_episode_count', 'last_jw_check_at',
  'next_jw_check_at', 'pending_episodes', 'expected_episode_count', 'episode_schedule',
  'calendar_error', 'last_error', 'started_at', 'created_at', 'site_wait_days'
];
const SITE_CHECK_FROM_COLUMN = 'site_check_from_at';
const COLUMN_LIST = [...COLUMNS, SITE_CHECK_FROM_COLUMN].join(', ');

class SnapshotError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

function invalidSnapshot() {
  throw new SnapshotError('invalid_follow_snapshot');
}

function isId(value) {
  return typeof value === 'string' && /^[1-9]\d{0,18}$/.test(value) && BigInt(value) <= MAX_BIGINT;
}

function readSnapshot(body) {
  if (typeof body !== 'string') invalidSnapshot();
  let snapshot;
  try { snapshot = JSON.parse(body); } catch { invalidSnapshot(); }
  if (!snapshot || snapshot.schemaVersion !== SNAPSHOT_VERSION || Object.keys(snapshot).length !== 3
    || !isId(snapshot.nextId) || !Array.isArray(snapshot.rows)) invalidSnapshot();
  const nextId = BigInt(snapshot.nextId);
  for (const row of snapshot.rows) {
    if (!row || typeof row !== 'object'
      || Object.keys(row).length !== COLUMNS.length + Number(Object.hasOwn(row, SITE_CHECK_FROM_COLUMN))
      || !COLUMNS.every(column => Object.hasOwn(row, column)) || !isId(row.id)
      || BigInt(row.id) >= nextId || !Number.isSafeInteger(row.run_number) || row.run_number < 1) {
      invalidSnapshot();
    }
  }
  return snapshot;
}

function createFollowSnapshot({db}) {
  return {
    async exportSnapshot() {
      return db.withTransaction(async client => {
        await client.query('SET TRANSACTION READ ONLY');
        await client.query("SET LOCAL TIME ZONE 'UTC'");
        const {rows: [row]} = await client.query(`
          SELECT jsonb_build_object(
            'schemaVersion', $1::integer,
            'nextId', GREATEST(
              CASE WHEN sequence.is_called THEN sequence.last_value + 1 ELSE sequence.last_value END,
              MAX(run.id) + 1
            )::text,
            'rows', COALESCE(
              jsonb_agg(to_jsonb(run) || jsonb_build_object('id', run.id::text, 'tmdb_id', run.tmdb_id::text)
                ORDER BY run.id) FILTER (WHERE run.id IS NOT NULL),
              '[]'::jsonb
            )
          )::text AS snapshot
          FROM follow_runs_id_seq AS sequence
          LEFT JOIN follow_runs AS run ON TRUE
          GROUP BY sequence.is_called, sequence.last_value
        `, [SNAPSHOT_VERSION]);
        return row.snapshot;
      });
    },

    async importSnapshot(body) {
      const snapshot = readSnapshot(body);
      return db.withTransaction(async client => {
        await client.query('LOCK TABLE follow_runs IN SHARE ROW EXCLUSIVE MODE');
        const {rows: [state]} = await client.query('SELECT EXISTS (SELECT 1 FROM follow_runs) AS occupied');
        if (state.occupied) throw new SnapshotError('follow_snapshot_target_not_empty');

        // Use the original JSON so JavaScript never rounds stored numeric metadata or timestamps.
        await client.query(`
          INSERT INTO follow_runs (${COLUMN_LIST}) OVERRIDING SYSTEM VALUE
          SELECT ${COLUMN_LIST}
          FROM jsonb_populate_recordset(NULL::follow_runs, $1::jsonb -> 'rows')
        `, [body]);
        // PostgreSQL requires a literal here. readSnapshot accepts only a positive BIGINT.
        await client.query('ALTER SEQUENCE follow_runs_id_seq RESTART WITH ' + snapshot.nextId);
        const roots = snapshot.rows.filter(row => row.run_number === 1).length;
        return {rows: snapshot.rows.length, roots, children: snapshot.rows.length - roots};
      });
    }
  };
}

module.exports = {createFollowSnapshot, SnapshotError};
