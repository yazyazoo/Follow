exports.up = pgm => {
  pgm.sql(`
    CREATE TABLE follow_runs (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      root_workflow_id TEXT NOT NULL CHECK (char_length(root_workflow_id) BETWEEN 1 AND 256),
      workflow_id TEXT NOT NULL UNIQUE CHECK (char_length(workflow_id) BETWEEN 1 AND 256),
      run_number INTEGER NOT NULL CHECK (run_number > 0),
      rar_links JSONB NOT NULL CHECK (jsonb_typeof(rar_links) = 'array'),
      registration JSONB CHECK (registration IS NULL OR jsonb_typeof(registration) = 'object'),
      tmdb_id BIGINT CHECK (tmdb_id IS NULL OR tmdb_id > 0),
      season_number INTEGER CHECK (season_number IS NULL OR season_number >= 0),
      follow_enabled BOOLEAN,
      status TEXT CHECK (status IS NULL OR status IN ('active', 'waiting_emby', 'error', 'completed')),
      next_site_check_at TIMESTAMPTZ,
      last_site_check_at TIMESTAMPTZ,
      next_emby_check_at TIMESTAMPTZ,
      last_emby_check_at TIMESTAMPTZ,
      emby_baseline JSONB CHECK (emby_baseline IS NULL OR jsonb_typeof(emby_baseline) = 'object'),
      emby_coverage JSONB CHECK (emby_coverage IS NULL OR jsonb_typeof(emby_coverage) = 'object'),
      expected_run_episodes JSONB CHECK (
        expected_run_episodes IS NULL OR jsonb_typeof(expected_run_episodes) = 'array'
      ),
      tmdb_episode_count INTEGER CHECK (tmdb_episode_count IS NULL OR tmdb_episode_count > 0),
      last_jw_check_at TIMESTAMPTZ,
      next_jw_check_at TIMESTAMPTZ,
      pending_episodes JSONB NOT NULL DEFAULT '[]'::jsonb
        CHECK (jsonb_typeof(pending_episodes) = 'array'),
      expected_episode_count INTEGER CHECK (
        expected_episode_count IS NULL OR expected_episode_count > 0
      ),
      episode_schedule JSONB NOT NULL DEFAULT '[]'::jsonb
        CHECK (jsonb_typeof(episode_schedule) = 'array'),
      calendar_error JSONB CHECK (calendar_error IS NULL OR jsonb_typeof(calendar_error) = 'object'),
      last_error JSONB CHECK (last_error IS NULL OR jsonb_typeof(last_error) = 'object'),
      started_at TIMESTAMPTZ NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (root_workflow_id, run_number),
      CHECK (
        (run_number = 1
          AND root_workflow_id = workflow_id
          AND registration IS NOT NULL
          AND tmdb_id IS NOT NULL
          AND season_number IS NOT NULL
          AND follow_enabled IS NOT NULL
          AND status IS NOT NULL
          AND episode_schedule IS NOT NULL)
        OR
        (run_number > 1
          AND root_workflow_id <> workflow_id
          AND registration IS NULL
          AND tmdb_id IS NULL
          AND season_number IS NULL
          AND follow_enabled IS NULL
          AND status IS NULL
          AND next_site_check_at IS NULL
          AND last_site_check_at IS NULL
          AND next_emby_check_at IS NULL
          AND last_emby_check_at IS NULL
          AND emby_baseline IS NULL
          AND emby_coverage IS NULL
          AND expected_run_episodes IS NULL
          AND tmdb_episode_count IS NULL
          AND last_jw_check_at IS NULL
          AND next_jw_check_at IS NULL
          AND pending_episodes = '[]'::jsonb
          AND expected_episode_count IS NULL
          AND episode_schedule = '[]'::jsonb
          AND calendar_error IS NULL
          AND last_error IS NULL)
      )
    );

    CREATE INDEX follow_runs_root_idx ON follow_runs (root_workflow_id, run_number);
    CREATE INDEX follow_runs_site_due_idx ON follow_runs (next_site_check_at)
      WHERE run_number = 1 AND follow_enabled = TRUE AND status = 'active';
    CREATE INDEX follow_runs_emby_due_idx ON follow_runs (next_emby_check_at)
      WHERE run_number = 1 AND follow_enabled = TRUE AND status = 'waiting_emby';
    CREATE INDEX follow_runs_calendar_due_idx ON follow_runs (next_jw_check_at)
      WHERE run_number = 1 AND follow_enabled = TRUE AND status IN ('active', 'waiting_emby');
  `);
};

exports.down = pgm => pgm.sql('DROP TABLE follow_runs;');
