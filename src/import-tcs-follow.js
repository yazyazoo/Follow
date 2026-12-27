const {isDeepStrictEqual} = require('node:util');

class FollowImportError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

function fail(code) {
  throw new FollowImportError(code);
}

function requiredDate(value) {
  const result = value instanceof Date ? new Date(value) : new Date(value);
  if (Number.isNaN(result.getTime())) fail('follow_import_invalid_date');
  return result;
}

function optionalDate(value) {
  return value === null || value === undefined ? null : requiredDate(value);
}

function integer(value, {positive = false, zero = false} = {}) {
  const result = Number(value);
  if (!Number.isSafeInteger(result) || (positive && result < 1) || (!zero && result < 0)) {
    fail('follow_import_invalid_number');
  }
  return result;
}

function json(value, fallback = null) {
  const source = value === undefined ? fallback : value;
  return source === null ? null : JSON.parse(JSON.stringify(source));
}

function nextSiteCheck(value, cutoverAt) {
  const current = optionalDate(value);
  return !current || current < cutoverAt ? new Date(cutoverAt) : current;
}

function mapLegacyRow(row, cutoverAt) {
  if (!row || typeof row.root_workflow_id !== 'string' || typeof row.workflow_id !== 'string') {
    fail('follow_import_invalid_row');
  }
  const runNumber = integer(row.run_number, {positive: true});
  const root = runNumber === 1;
  if (root !== (row.root_workflow_id === row.workflow_id)) fail('follow_import_invalid_run_shape');
  if (!Array.isArray(row.rar_links) || !Array.isArray(row.pending_episodes)
    || !Array.isArray(row.episode_schedule)) fail('follow_import_invalid_row');
  if (root && !['active', 'waiting', 'error'].includes(row.status)) fail('follow_import_invalid_status');

  const status = root ? (row.status === 'error' ? 'error' : 'active') : null;
  return {
    id: String(row.id),
    rootWorkflowId: row.root_workflow_id,
    workflowId: row.workflow_id,
    runNumber,
    rarLinks: json(row.rar_links, []),
    registration: json(row.registration),
    tmdbId: row.tmdb_id === null ? null : integer(row.tmdb_id, {positive: true}),
    seasonNumber: row.season_number === null ? null : integer(row.season_number, {zero: true}),
    followEnabled: row.follow_enabled,
    status,
    nextSiteCheckAt: root && status === 'active' ? nextSiteCheck(row.next_landing_check_at, cutoverAt) : null,
    lastSiteCheckAt: root ? optionalDate(row.last_landing_check_at) : null,
    nextEmbyCheckAt: null,
    lastEmbyCheckAt: null,
    embyBaseline: null,
    embyCoverage: null,
    expectedRunEpisodes: null,
    tmdbEpisodeCount: null,
    lastJwCheckAt: root ? optionalDate(row.last_jw_check_at) : null,
    nextJwCheckAt: root ? optionalDate(row.next_jw_check_at) : null,
    pendingEpisodes: json(row.pending_episodes, []),
    expectedEpisodeCount: row.expected_episode_count === null
      ? null : integer(row.expected_episode_count, {positive: true}),
    episodeSchedule: json(row.episode_schedule, []),
    calendarError: null,
    lastError: json(row.last_error),
    startedAt: requiredDate(row.started_at),
    createdAt: requiredDate(row.created_at)
  };
}

function comparable(row) {
  const date = value => value ? new Date(value).toISOString() : null;
  const value = (camel, snake) => Object.hasOwn(row, camel) ? row[camel] : row[snake];
  return {
    id: String(row.id), rootWorkflowId: value('rootWorkflowId', 'root_workflow_id'),
    workflowId: value('workflowId', 'workflow_id'),
    runNumber: Number(value('runNumber', 'run_number')),
    rarLinks: value('rarLinks', 'rar_links'), registration: row.registration,
    tmdbId: value('tmdbId', 'tmdb_id') === null ? null : Number(value('tmdbId', 'tmdb_id')),
    seasonNumber: value('seasonNumber', 'season_number') === null
      ? null : Number(value('seasonNumber', 'season_number')),
    followEnabled: value('followEnabled', 'follow_enabled'), status: row.status,
    nextSiteCheckAt: date(value('nextSiteCheckAt', 'next_site_check_at')),
    lastSiteCheckAt: date(value('lastSiteCheckAt', 'last_site_check_at')),
    nextEmbyCheckAt: date(value('nextEmbyCheckAt', 'next_emby_check_at')),
    lastEmbyCheckAt: date(value('lastEmbyCheckAt', 'last_emby_check_at')),
    embyBaseline: value('embyBaseline', 'emby_baseline'),
    embyCoverage: value('embyCoverage', 'emby_coverage'),
    expectedRunEpisodes: value('expectedRunEpisodes', 'expected_run_episodes'),
    tmdbEpisodeCount: value('tmdbEpisodeCount', 'tmdb_episode_count') === null
      ? null : Number(value('tmdbEpisodeCount', 'tmdb_episode_count')),
    lastJwCheckAt: date(value('lastJwCheckAt', 'last_jw_check_at')),
    nextJwCheckAt: date(value('nextJwCheckAt', 'next_jw_check_at')),
    pendingEpisodes: value('pendingEpisodes', 'pending_episodes'),
    expectedEpisodeCount: value('expectedEpisodeCount', 'expected_episode_count') === null
      ? null : Number(value('expectedEpisodeCount', 'expected_episode_count')),
    episodeSchedule: value('episodeSchedule', 'episode_schedule'),
    calendarError: value('calendarError', 'calendar_error'),
    lastError: value('lastError', 'last_error'),
    startedAt: date(value('startedAt', 'started_at')),
    createdAt: date(value('createdAt', 'created_at'))
  };
}

function validateHistory(rows) {
  if (!Array.isArray(rows) || rows.length === 0) fail('follow_import_empty_source');
  const ids = new Set();
  const workflows = new Set();
  const roots = new Map();
  for (const row of rows) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) fail('follow_import_invalid_row');
    if (ids.has(String(row.id)) || workflows.has(row.workflow_id)) fail('follow_import_duplicate_identity');
    ids.add(String(row.id));
    workflows.add(row.workflow_id);
    const history = roots.get(row.root_workflow_id) || [];
    history.push(Number(row.run_number));
    roots.set(row.root_workflow_id, history);
  }
  for (const history of roots.values()) {
    history.sort((left, right) => left - right);
    if (history.some((number, index) => number !== index + 1)) fail('follow_import_invalid_run_sequence');
  }
}

async function importTcsFollowRows({db, rows, cutoverAt = new Date()}) {
  const cutover = requiredDate(cutoverAt);
  validateHistory(rows);
  const mapped = rows.map(row => mapLegacyRow(row, cutover));
  return db.withTransaction(async client => {
    await client.query('LOCK TABLE follow_runs IN SHARE ROW EXCLUSIVE MODE');
    const {rows: [{count}]} = await client.query('SELECT COUNT(*)::integer AS count FROM follow_runs');
    if (count !== 0) fail('follow_import_target_not_empty');
    for (const row of mapped) {
      await client.query(`
        INSERT INTO follow_runs (
          id, root_workflow_id, workflow_id, run_number, rar_links, registration,
          tmdb_id, season_number, follow_enabled, status, next_site_check_at,
          last_site_check_at, next_emby_check_at, last_emby_check_at, emby_baseline,
          emby_coverage, expected_run_episodes, tmdb_episode_count, last_jw_check_at,
          next_jw_check_at, pending_episodes, expected_episode_count, episode_schedule,
          calendar_error, last_error, started_at, created_at
        ) OVERRIDING SYSTEM VALUE VALUES (
          $1, $2, $3, $4, $5::jsonb, $6::jsonb, $7, $8, $9, $10, $11, $12,
          $13, $14, $15::jsonb, $16::jsonb, $17::jsonb, $18, $19, $20,
          $21::jsonb, $22, $23::jsonb, $24::jsonb, $25::jsonb, $26, $27
        )
      `, [row.id, row.rootWorkflowId, row.workflowId, row.runNumber,
        JSON.stringify(row.rarLinks), row.registration === null ? null : JSON.stringify(row.registration),
        row.tmdbId, row.seasonNumber, row.followEnabled, row.status, row.nextSiteCheckAt,
        row.lastSiteCheckAt, row.nextEmbyCheckAt, row.lastEmbyCheckAt,
        row.embyBaseline === null ? null : JSON.stringify(row.embyBaseline),
        row.embyCoverage === null ? null : JSON.stringify(row.embyCoverage),
        row.expectedRunEpisodes === null ? null : JSON.stringify(row.expectedRunEpisodes),
        row.tmdbEpisodeCount, row.lastJwCheckAt, row.nextJwCheckAt,
        JSON.stringify(row.pendingEpisodes), row.expectedEpisodeCount,
        JSON.stringify(row.episodeSchedule),
        row.calendarError === null ? null : JSON.stringify(row.calendarError),
        row.lastError === null ? null : JSON.stringify(row.lastError), row.startedAt, row.createdAt]);
    }
    await client.query(`
      SELECT setval(pg_get_serial_sequence('follow_runs', 'id'), MAX(id), TRUE) FROM follow_runs
    `);
    const {rows: stored} = await client.query('SELECT * FROM follow_runs ORDER BY id');
    if (!isDeepStrictEqual(stored.map(comparable), mapped.map(comparable))) {
      fail('follow_import_verification_failed');
    }
    return {rows: mapped.length, roots: mapped.filter(row => row.runNumber === 1).length,
      children: mapped.filter(row => row.runNumber > 1).length};
  });
}

module.exports = {FollowImportError, importTcsFollowRows};
