const assert = require('node:assert/strict');
const test = require('node:test');

test('TaskFlow performs only template, Submission, Create and Start operations', async () => {
  const calls = [];
  const replies = [
    {id: 'root'},
    [{type: 'jdownloader', enabled: true, id: 'jd'}],
    [{taskflow_id: 'pkg', jd_id: 'jd-pkg'}],
    {id: 'child'},
    {id: 'child', started_at: '2026-12-18T12:00:00.000Z'}
  ];
  const {TaskflowClient} = require('../src/integrations/taskflow');
  const client = new TaskflowClient({baseUrl: 'https://taskflow.example', token: 'secret', timeoutMs: 1000,
    fetcher: async (url, options) => { calls.push({url, options}); return {ok: true, status: 200,
      json: async () => replies.shift()}; }});
  assert.equal((await client.getWorkflow('root')).id, 'root');
  assert.deepEqual(await client.submitToJDownloader([{name: 'Series', links: ['https://files/a.rar']}]), ['pkg']);
  assert.equal(await client.createWorkflow({name: 'child'}), 'child');
  assert.equal(await client.startWorkflow('child'), '2026-12-18T12:00:00.000Z');
  assert.equal('getWorkflowStatus' in client, false);
  assert.deepEqual(calls.map(call => new URL(call.url).pathname), [
    '/api/v1/workflows/root', '/api/v1/integrations', '/api/v1/integrations/jd/submission',
    '/api/v1/workflows', '/api/v1/workflows/child/start'
  ]);
});
