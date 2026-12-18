const {Pool} = require('pg');

function createDatabase({url}) {
  const pool = new Pool({connectionString: url});

  async function withTransaction(operation) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const result = await operation(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  return Object.freeze({
    query: (text, values) => pool.query(text, values),
    withTransaction,
    close: () => pool.end()
  });
}

module.exports = {createDatabase};
