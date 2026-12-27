exports.up = pgm => {
  pgm.sql(`
    ALTER TABLE follow_runs ADD COLUMN site_wait_days DOUBLE PRECISION
      CHECK (site_wait_days IS NULL OR (run_number = 1 AND site_wait_days > 0 AND site_wait_days < 'Infinity'::double precision));
  `);
};

exports.down = pgm => pgm.sql('ALTER TABLE follow_runs DROP COLUMN site_wait_days');
