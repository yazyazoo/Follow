exports.up = pgm => {
  pgm.sql(`
    ALTER TABLE follow_runs ADD COLUMN site_check_from_at TIMESTAMPTZ
      CHECK (site_check_from_at IS NULL OR run_number = 1);
  `);
};

exports.down = pgm => pgm.sql('ALTER TABLE follow_runs DROP COLUMN site_check_from_at');
