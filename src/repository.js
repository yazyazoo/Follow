const {isDeepStrictEqual} = require('node:util');
const {DEFAULT_SITE_WAIT_DAYS, isSiteWaitDays} = require('./domain/site-wait');

const SITE_WAIT_DAYS = 'COALESCE(root.site_wait_days, $1::double precision)';
const LATEST_RUN = `
  JOIN LATERAL (
    SELECT started_at FROM follow_runs WHERE root_workflow_id = root.root_workflow_id
    ORDER BY run_number DESC LIMIT 1
  ) AS latest ON TRUE
`;
const SITE_WAIT_UNTIL = `COALESCE(root.site_check_from_at,
  latest.started_at + ${SITE_WAIT_DAYS} * INTERVAL '24 hours')`;
const SITE_CHECK_AT = `CASE
  WHEN root.site_check_from_at IS NOT NULL AND
    (root.last_site_check_at IS NULL OR root.last_site_check_at < root.site_check_from_at)
    THEN root.site_check_from_at
  WHEN root.next_site_check_at IS NOT NULL THEN GREATEST(root.next_site_check_at, ${SITE_WAIT_UNTIL})
  END`;
const ROOT_TIMING = `${SITE_WAIT_DAYS} AS effective_site_wait_days, ${SITE_WAIT_UNTIL} AS site_wait_until,
  ${SITE_CHECK_AT} AS effective_site_check_at`;

class FollowRepositoryError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

function fail(code) {
  throw new FollowRepositoryError(code);
}

function workflowId(value) {
  if (typeof value !== 'string' || value.length < 1 || value.length > 256) fail('invalid_workflow_id');
  return value;
}

function date(value, code = 'invalid_date') {
  const result = value instanceof Date ? new Date(value) : new Date(value);
  if (Number.isNaN(result.getTime())) fail(code);
  return result;
}

function positiveInteger(value, code) {
  if (!Number.isSafeInteger(value) || value <= 0) fail(code);
  return value;
}

function seasonNumber(value) {
  if (!Number.isSafeInteger(value) || value < 0) fail('invalid_season_number');
  return value;
}

function object(value, code) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(code);
  return value;
}

function jsonObject(value, code) {
  return JSON.parse(JSON.stringify(object(value, code)));
}

function links(value, {allowEmpty = false} = {}) {
  if (!Array.isArray(value) || (!allowEmpty && value.length === 0)) fail('invalid_rar_links');
  const normalized = value.map(item => {
    if (typeof item !== 'string') fail('invalid_rar_links');
    let url;
    try {
      url = new URL(item);
    } catch {
      fail('invalid_rar_links');
    }
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) fail('invalid_rar_links');
    url.hash = '';
    return url.href;
  });
  return [...new Set(normalized)];
}

function episodeNumbers(value, code = 'invalid_submitted_episodes') {
  if (value === undefined) return null;
  if (!Array.isArray(value) || value.length === 0
    || value.some(item => !Number.isSafeInteger(item) || item < 0)) fail(code);
  return [...new Set(value)].sort((a, b) => a - b);
}

function mapRow(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    rootWorkflowId: row.root_workflow_id,
    workflowId: row.workflow_id,
    runNumber: Number(row.run_number),
    rarLinks: row.rar_links,
    registration: row.registration,
    tmdbId: row.tmdb_id === null ? null : Number(row.tmdb_id),
    seasonNumber: row.season_number === null ? null : Number(row.season_number),
    followEnabled: row.follow_enabled,
    status: row.status,
    nextSiteCheckAt: row.effective_site_check_at ?? row.next_site_check_at,
    siteWaitUntil: row.site_wait_until ?? null,
    siteCheckFromAt: row.site_check_from_at ?? null,
    siteWaitDays: row.effective_site_wait_days ?? row.site_wait_days ?? null,
    lastSiteCheckAt: row.last_site_check_at,
    nextEmbyCheckAt: row.next_emby_check_at,
    lastEmbyCheckAt: row.last_emby_check_at,
    embyBaseline: row.emby_baseline,
    embyCoverage: row.emby_coverage,
    expectedRunEpisodes: row.expected_run_episodes,
    tmdbEpisodeCount: row.tmdb_episode_count === null ? null : Number(row.tmdb_episode_count),
    lastJwCheckAt: row.last_jw_check_at,
    nextJwCheckAt: row.next_jw_check_at,
    pendingEpisodes: row.pending_episodes,
    expectedEpisodeCount: row.expected_episode_count === null ? null : Number(row.expected_episode_count),
    episodeSchedule: row.episode_schedule,
    lastCalendarCheckAt: row.last_jw_check_at,
    nextCalendarCheckAt: row.next_jw_check_at,
    calendarError: row.calendar_error,
    lastError: row.last_error,
    startedAt: row.started_at,
    createdAt: row.created_at
  };
}

function normalizeRoot(input) {
  const rootWorkflowId = workflowId(input?.rootWorkflowId);
  const currentWorkflowId = workflowId(input?.workflowId);
  if (rootWorkflowId !== currentWorkflowId) fail('invalid_root_workflow');
  const registration = jsonObject(input.registration, 'invalid_registration');
  return {
    rootWorkflowId,
    workflowId: currentWorkflowId,
    rarLinks: links(input.rarLinks, {allowEmpty: true}),
    registration,
    tmdbId: positiveInteger(input.tmdbId, 'invalid_tmdb_id'),
    seasonNumber: seasonNumber(input.seasonNumber),
    submittedEpisodes: episodeNumbers(registration.submittedEpisodes),
    startedAt: date(input.startedAt, 'invalid_started_at')
  };
}

function normalizeChild(input) {
  const rootWorkflowId = workflowId(input?.rootWorkflowId);
  const currentWorkflowId = workflowId(input?.workflowId);
  if (rootWorkflowId === currentWorkflowId) fail('invalid_child_workflow');
  return {
    rootWorkflowId,
    workflowId: currentWorkflowId,
    rarLinks: links(input.rarLinks),
    startedAt: date(input.startedAt, 'invalid_started_at')
  };
}

function sameRegistration(row, input) {
  return row.root_workflow_id === input.rootWorkflowId
    && row.workflow_id === input.workflowId
    && Number(row.tmdb_id) === input.tmdbId
    && Number(row.season_number) === input.seasonNumber
    && isDeepStrictEqual(row.rar_links, input.rarLinks)
    && isDeepStrictEqual(row.registration, input.registration)
    && new Date(row.started_at).getTime() === input.startedAt.getTime();
}

class FollowRepository {
  constructor({db, now = () => new Date(), siteWaitDays = DEFAULT_SITE_WAIT_DAYS, embyCheckIntervalMinutes}) {
    this.db = db;
    this.embyCheckIntervalMinutes = embyCheckIntervalMinutes;
    this.now = now;
    this.siteWaitDays = siteWaitDays;
  }

  async register(input) {
    const root = normalizeRoot(input);
    const now = this.now();
    const waiting = root.submittedEpisodes !== null;
    return this.db.withTransaction(async client => {
      const {rows: inserted} = await client.query(`
        INSERT INTO follow_runs (
          root_workflow_id, workflow_id, run_number, rar_links, registration,
          tmdb_id, season_number, follow_enabled, status, next_site_check_at,
          next_emby_check_at, expected_run_episodes, episode_schedule,
          next_jw_check_at, started_at
        ) VALUES (
          $1, $2, 1, $3::jsonb, $4::jsonb, $5, $6, TRUE, $7, $8, $9,
          $10::jsonb, '[]'::jsonb, $11, $12
        )
        ON CONFLICT (root_workflow_id, run_number) DO NOTHING
        RETURNING *
      `, [
        root.rootWorkflowId,
        root.workflowId,
        JSON.stringify(root.rarLinks),
        JSON.stringify(root.registration),
        root.tmdbId,
        root.seasonNumber,
        waiting ? 'waiting_emby' : 'active',
        waiting ? null : now,
        waiting ? new Date(root.startedAt.getTime() + this.embyCheckIntervalMinutes * 60_000) : null,
        root.submittedEpisodes === null ? null : JSON.stringify(root.submittedEpisodes),
        now,
        root.startedAt
      ]);
      if (inserted[0]) return {created: true, root: mapRow(inserted[0])};
      const {rows: [existing]} = await client.query(`
        SELECT * FROM follow_runs WHERE root_workflow_id = $1 AND run_number = 1
      `, [root.rootWorkflowId]);
      if (!sameRegistration(existing, root)) fail('registration_conflict');
      return {created: false, root: mapRow(existing)};
    });
  }

  async getRoot(rootWorkflowId) {
    const {rows: [row]} = await this.db.query(`
      SELECT root.*, ${ROOT_TIMING} FROM follow_runs AS root ${LATEST_RUN}
      WHERE root.root_workflow_id = $2 AND root.run_number = 1
    `, [this.siteWaitDays, workflowId(rootWorkflowId)]);
    return mapRow(row);
  }

  async listRoots() {
    const {rows} = await this.db.query(`
      SELECT root.*, ${ROOT_TIMING}
      FROM follow_runs AS root ${LATEST_RUN}
      WHERE root.run_number = 1 ORDER BY root.created_at, root.id
    `, [this.siteWaitDays]);
    return rows.map(mapRow);
  }

  async listRuns(rootWorkflowId) {
    const {rows} = await this.db.query(`
      SELECT * FROM follow_runs
      WHERE root_workflow_id = $1 ORDER BY run_number
    `, [workflowId(rootWorkflowId)]);
    return rows.map(mapRow);
  }

  async listConsumedLinks(rootWorkflowId, client = this.db) {
    const {rows} = await client.query(`
      SELECT rar_links FROM follow_runs WHERE root_workflow_id = $1 ORDER BY run_number
    `, [workflowId(rootWorkflowId)]);
    if (rows.length === 0) fail('follow_not_found');
    return [...new Set(rows.flatMap(row => row.rar_links))].sort();
  }

  async listDueSites(at) {
    const {rows} = await this.db.query(`
      SELECT root.*, ${SITE_CHECK_AT} AS effective_site_check_at
      FROM follow_runs AS root ${LATEST_RUN}
      WHERE root.run_number = 1 AND root.follow_enabled = TRUE AND root.status = 'active'
        AND (${SITE_CHECK_AT}) <= $2
      ORDER BY effective_site_check_at, root.id
    `, [this.siteWaitDays, date(at)]);
    return rows.map(mapRow);
  }

  async listDueEmby(at) {
    const {rows} = await this.db.query(`
      SELECT * FROM follow_runs
      WHERE run_number = 1 AND follow_enabled = TRUE AND status = 'waiting_emby'
        AND next_emby_check_at <= $1
      ORDER BY next_emby_check_at, id
    `, [date(at)]);
    return rows.map(mapRow);
  }

  async listCalendarDue(at) {
    const {rows} = await this.db.query(`
      SELECT * FROM follow_runs
      WHERE run_number = 1 AND follow_enabled = TRUE
        AND status IN ('active', 'waiting_emby') AND (next_jw_check_at IS NULL OR next_jw_check_at <= $1)
      ORDER BY next_jw_check_at, id
    `, [date(at)]);
    return rows.map(mapRow);
  }

  async appendRun(input) {
    const child = normalizeChild(input);
    return this.db.withTransaction(async client => {
      const {rows: [root]} = await client.query(`
        SELECT id FROM follow_runs
        WHERE root_workflow_id = $1 AND run_number = 1 FOR UPDATE
      `, [child.rootWorkflowId]);
      if (!root) fail('follow_not_found');
      const consumed = new Set(await this.listConsumedLinks(child.rootWorkflowId, client));
      if (child.rarLinks.some(link => consumed.has(link))) fail('links_already_consumed');
      const {rows: [number]} = await client.query(`
        SELECT MAX(run_number) + 1 AS next_run FROM follow_runs WHERE root_workflow_id = $1
      `, [child.rootWorkflowId]);
      const {rows: [row]} = await client.query(`
        INSERT INTO follow_runs (root_workflow_id, workflow_id, run_number, rar_links, started_at)
        VALUES ($1, $2, $3, $4::jsonb, $5) RETURNING *
      `, [child.rootWorkflowId, child.workflowId, Number(number.next_run),
        JSON.stringify(child.rarLinks), child.startedAt]);
      await client.query(`UPDATE follow_runs SET site_check_from_at = NULL
        WHERE id = $1 AND site_check_from_at IS NOT NULL`, [root.id]);
      return mapRow(row);
    });
  }

  async updateLanding(rootWorkflowId, {sourceVariantKey, quality, type, url}) {
    if (typeof sourceVariantKey !== 'string' || !sourceVariantKey
      || !['1080p', '2160p'].includes(quality) || !['lficrypt', 'controlc'].includes(type)) {
      fail('invalid_landing_update');
    }
    let landing;
    try {
      landing = new URL(url);
    } catch {
      fail('invalid_landing_update');
    }
    if (landing.protocol !== 'https:' || landing.username || landing.password) fail('invalid_landing_update');
    landing.hash = '';
    return this.db.withTransaction(async client => {
      const {rows: [stored]} = await client.query(`
        SELECT registration FROM follow_runs
        WHERE root_workflow_id = $1 AND run_number = 1 FOR UPDATE
      `, [workflowId(rootWorkflowId)]);
      if (!stored) fail('follow_not_found');
      const registration = jsonObject(stored.registration, 'invalid_registration');
      const version = registration.versions?.find(item => item.sourceVariantKey === sourceVariantKey
        && item.quality === quality);
      if (!version) fail('follow_version_not_found');
      version.landingUrl = landing.href;
      version.deliveryPath = {...version.deliveryPath, type, entryUrl: landing.href, lastUnlockedUrl: landing.href};
      const {rows: [row]} = await client.query(`
        UPDATE follow_runs SET registration = $2::jsonb
        WHERE root_workflow_id = $1 AND run_number = 1 RETURNING *
      `, [workflowId(rootWorkflowId), JSON.stringify(registration)]);
      return mapRow(row);
    });
  }

  async markWaitingEmby(rootWorkflowId, {baseline, checkedAt, nextCheckAt}) {
    const {rows: [row]} = await this.db.query(`
      UPDATE follow_runs SET status = 'waiting_emby', next_site_check_at = NULL,
        last_site_check_at = $2, next_emby_check_at = $3,
        emby_baseline = $4::jsonb, last_error = NULL
      WHERE root_workflow_id = $1 AND run_number = 1 AND follow_enabled = TRUE
      RETURNING *
    `, [workflowId(rootWorkflowId), date(checkedAt), date(nextCheckAt),
      JSON.stringify(jsonObject(baseline, 'invalid_emby_baseline'))]);
    if (!row) fail('follow_not_found');
    return mapRow(row);
  }

  async scheduleNextSiteCheck(rootWorkflowId, {checkedAt, nextCheckAt}) {
    const {rows: [row]} = await this.db.query(`
      UPDATE follow_runs SET last_site_check_at = $2, next_site_check_at = $3,
        last_error = NULL
      WHERE root_workflow_id = $1 AND run_number = 1 AND follow_enabled = TRUE
        AND status = 'active'
      RETURNING *
    `, [workflowId(rootWorkflowId), date(checkedAt), date(nextCheckAt)]);
    if (!row) fail('follow_not_found');
    return mapRow(row);
  }

  async setExpectedRunEpisodes(rootWorkflowId, runWorkflowId, episodes) {
    const rootId = workflowId(rootWorkflowId);
    const runId = workflowId(runWorkflowId);
    const expected = episodeNumbers(episodes, 'invalid_expected_episodes');
    if (!expected) fail('invalid_expected_episodes');
    return this.db.withTransaction(async client => {
      const {rows: [root]} = await client.query(`
        SELECT status, follow_enabled FROM follow_runs
        WHERE root_workflow_id = $1 AND run_number = 1 FOR UPDATE
      `, [rootId]);
      if (!root) fail('follow_not_found');
      if (root.status !== 'waiting_emby' || !root.follow_enabled) fail('follow_not_waiting_emby');
      const {rows: [run]} = await client.query(`
        SELECT workflow_id FROM follow_runs WHERE root_workflow_id = $1
        ORDER BY run_number DESC LIMIT 1
      `, [rootId]);
      if (run.workflow_id !== runId) fail('follow_run_not_current');
      const {rows: [row]} = await client.query(`
        UPDATE follow_runs SET expected_run_episodes = $2::jsonb
        WHERE root_workflow_id = $1 AND run_number = 1 RETURNING *
      `, [rootId, JSON.stringify(expected)]);
      return mapRow(row);
    });
  }

  async markEmbyWaiting(rootWorkflowId, {coverage, checkedAt, nextCheckAt}) {
    const {rows: [row]} = await this.db.query(`
      UPDATE follow_runs SET last_emby_check_at = $2, next_emby_check_at = $3,
        emby_coverage = $4::jsonb, last_error = NULL
      WHERE root_workflow_id = $1 AND run_number = 1 AND follow_enabled = TRUE
        AND status = 'waiting_emby'
      RETURNING *
    `, [workflowId(rootWorkflowId), date(checkedAt), date(nextCheckAt),
      JSON.stringify(jsonObject(coverage, 'invalid_emby_coverage'))]);
    if (!row) fail('follow_not_found');
    return mapRow(row);
  }

  async markActive(rootWorkflowId, {coverage, checkedAt, nextCheckAt}) {
    const {rows: [row]} = await this.db.query(`
      UPDATE follow_runs SET status = 'active', next_site_check_at = $3,
        last_emby_check_at = $2, next_emby_check_at = NULL,
        emby_baseline = NULL, emby_coverage = $4::jsonb,
        expected_run_episodes = NULL, last_error = NULL
      WHERE root_workflow_id = $1 AND run_number = 1 AND follow_enabled = TRUE
      RETURNING *
    `, [workflowId(rootWorkflowId), date(checkedAt), date(nextCheckAt),
      JSON.stringify(jsonObject(coverage, 'invalid_emby_coverage'))]);
    if (!row) fail('follow_not_found');
    return mapRow(row);
  }

  async markError(rootWorkflowId, {phase, detail, context, at = this.now()}) {
    if (typeof phase !== 'string' || !phase || typeof detail !== 'string' || !detail) {
      fail('invalid_follow_error');
    }
    const error = {phase, detail, at: date(at).toISOString()};
    if (context !== undefined) error.context = jsonObject(context, 'invalid_follow_error');
    const {rows: [row]} = await this.db.query(`
      UPDATE follow_runs SET status = 'error', next_site_check_at = NULL,
        next_emby_check_at = NULL, next_jw_check_at = NULL,
        last_error = $2::jsonb
      WHERE root_workflow_id = $1 AND run_number = 1 RETURNING *
    `, [workflowId(rootWorkflowId), JSON.stringify(error)]);
    if (!row) fail('follow_not_found');
    return mapRow(row);
  }

  async complete(rootWorkflowId, {coverage, totalEpisodes, at}) {
    const {rows: [row]} = await this.db.query(`
      UPDATE follow_runs SET status = 'completed', next_site_check_at = NULL,
        next_emby_check_at = NULL, next_jw_check_at = NULL,
        last_emby_check_at = $2, emby_baseline = NULL,
        emby_coverage = $3::jsonb, expected_run_episodes = NULL,
        tmdb_episode_count = $4, last_error = NULL
      WHERE root_workflow_id = $1 AND run_number = 1 RETURNING *
    `, [workflowId(rootWorkflowId), date(at),
      JSON.stringify(jsonObject(coverage, 'invalid_emby_coverage')),
      positiveInteger(totalEpisodes, 'invalid_tmdb_episode_count')]);
    if (!row) fail('follow_not_found');
    return mapRow(row);
  }

  async updateEpisodeSchedule(rootWorkflowId, {schedule, checkedAt, nextCheckAt, error}) {
    if (error !== undefined && error !== null) {
      const {rows: [row]} = await this.db.query(`
        UPDATE follow_runs SET last_jw_check_at = $2,
          next_jw_check_at = $3, calendar_error = $4::jsonb
        WHERE root_workflow_id = $1 AND run_number = 1 RETURNING *
      `, [workflowId(rootWorkflowId), date(checkedAt), date(nextCheckAt),
        JSON.stringify(jsonObject(error, 'invalid_calendar_error'))]);
      if (!row) fail('follow_not_found');
      return mapRow(row);
    }
    if (!Array.isArray(schedule)) fail('invalid_episode_schedule');
    const {rows: [row]} = await this.db.query(`
      UPDATE follow_runs SET episode_schedule = $2::jsonb,
        last_jw_check_at = $3, next_jw_check_at = $4,
        calendar_error = NULL
      WHERE root_workflow_id = $1 AND run_number = 1 RETURNING *
    `, [workflowId(rootWorkflowId), JSON.stringify(schedule), date(checkedAt), date(nextCheckAt)]);
    if (!row) fail('follow_not_found');
    return mapRow(row);
  }

  async setSiteWaitDays(rootWorkflowId, days) {
    if (!isSiteWaitDays(days)) fail('invalid_site_wait_days');
    const {rows: [row]} = await this.db.query(`
      UPDATE follow_runs SET site_wait_days = $2
      WHERE root_workflow_id = $1 AND run_number = 1 RETURNING *
    `, [workflowId(rootWorkflowId), days]);
    return mapRow(row);
  }

  async setSiteCheckFrom(rootWorkflowId, at) {
    const {rows: [row]} = await this.db.query(`
      UPDATE follow_runs SET site_check_from_at = $2
      WHERE root_workflow_id = $1 AND run_number = 1 RETURNING *
    `, [workflowId(rootWorkflowId), at === null ? null : date(at, 'invalid_site_check_from')]);
    return mapRow(row);
  }

  async setEnabled(rootWorkflowId, enabled) {
    if (typeof enabled !== 'boolean') fail('invalid_follow_enabled');
    const {rows: [row]} = await this.db.query(`
      UPDATE follow_runs SET follow_enabled = $2
      WHERE root_workflow_id = $1 AND run_number = 1 RETURNING *
    `, [workflowId(rootWorkflowId), enabled]);
    return mapRow(row);
  }

  async resume(rootWorkflowId, targetState) {
    if (!['active', 'waiting_emby'].includes(targetState)) fail('invalid_resume_state');
    const now = this.now();
    const {rows: [row]} = await this.db.query(`
      UPDATE follow_runs SET status = $2::text, last_error = NULL,
        next_site_check_at = CASE WHEN $2::text = 'active' THEN $3::timestamptz ELSE NULL END,
        next_emby_check_at = CASE WHEN $2::text = 'waiting_emby' THEN $3::timestamptz ELSE NULL END,
        next_jw_check_at = $3::timestamptz,
        emby_baseline = CASE WHEN $2::text = 'active' THEN NULL ELSE emby_baseline END,
        expected_run_episodes = CASE WHEN $2::text = 'active' THEN NULL ELSE expected_run_episodes END
      WHERE root_workflow_id = $1 AND run_number = 1 AND follow_enabled = TRUE
      RETURNING *
    `, [workflowId(rootWorkflowId), targetState, now]);
    if (!row) fail('follow_not_found');
    return mapRow(row);
  }

  async purge(rootWorkflowId) {
    const result = await this.db.query('DELETE FROM follow_runs WHERE root_workflow_id = $1',
      [workflowId(rootWorkflowId)]);
    return result.rowCount;
  }
}

module.exports = {FollowRepository, FollowRepositoryError};
