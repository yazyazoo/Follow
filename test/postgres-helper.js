const path = require('node:path');
const {Pool} = require('pg');
const {runner} = require('node-pg-migrate');

if (!process.env.DATABASE_URL) {
  process.loadEnvFile(path.join(__dirname, '..', 'config', 'tcs-follow.env'));
}

const databaseUrl = process.env.DATABASE_URL;

async function resetDatabase() {
  const pool = new Pool({connectionString: databaseUrl});
  await pool.query('DROP TABLE IF EXISTS follow_runs CASCADE');
  await pool.query('DROP TABLE IF EXISTS pgmigrations CASCADE');
  await pool.end();
  await runner({
    databaseUrl,
    dir: path.join(__dirname, '..', 'db', 'migrations'),
    direction: 'up',
    migrationsTable: 'pgmigrations',
    count: Infinity,
    log() {}
  });
}

module.exports = {databaseUrl, resetDatabase};
