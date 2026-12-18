const assert = require('node:assert/strict');
const test = require('node:test');

const {createWorkflowRunner} = require('../src/application/workflow-runner');

test('reads the template then performs Submission Create and Start exactly once', async () => {
  const calls = [];
  const runner = createWorkflowRunner({taskflow: {
    async getWorkflow(id) { calls.push(['template', id]); return {id, creation_payload: {preset: 'tv', packages: []}}; },
    async submitToJDownloader(packages) { calls.push(['submission', packages]); return ['jd-1']; },
    async createWorkflow(payload) { calls.push(['create', payload]); return 'child-2'; },
    async startWorkflow(id) { calls.push(['start', id]); return '2026-12-18T02:00:00.000Z'; }
  }});
  const result = await runner.runWorkflow({rootWorkflowId: 'root-1', groups: [
    {name: 'Show 1080p', quality: '1080p', links: ['https://archive.example/new.rar']}
  ]});
  assert.deepEqual(result, {workflowId: 'child-2',
    rarLinks: ['https://archive.example/new.rar'], startedAt: '2026-12-18T02:00:00.000Z'});
  assert.deepEqual(calls.map(call => call[0]), ['template', 'submission', 'create', 'start']);
  assert.deepEqual(calls[2][1], {preset: 'tv', packages: ['jd-1']});
});

test('stops at the failing phase without retrying later TaskFlow calls', async () => {
  const calls = [];
  const runner = createWorkflowRunner({taskflow: {
    async getWorkflow(id) { calls.push('template'); return {id, creation_payload: {packages: []}}; },
    async submitToJDownloader() { calls.push('submission'); throw new Error('downloader unavailable'); },
    async createWorkflow() { calls.push('create'); }, async startWorkflow() { calls.push('start'); }
  }});
  await assert.rejects(runner.runWorkflow({rootWorkflowId: 'root-1', groups: [
    {name: 'Show 1080p', quality: '1080p', links: ['https://archive.example/new.rar']}
  ]}), error => error.phase === 'submission');
  assert.deepEqual(calls, ['template', 'submission']);
});
