const assert = require('node:assert/strict');
const test = require('node:test');

test('Telegram sends one escaped plain-text message', async () => {
  const calls = [];
  const {TelegramClient} = require('../src/integrations/telegram');
  const client = new TelegramClient({botToken: 'secret', chatId: '123', timeoutMs: 1000,
    fetcher: async (url, options) => { calls.push({url, body: JSON.parse(options.body)});
      return {ok: true, json: async () => ({ok: true})}; }});
  await client.send('Follow <error>');
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].body, {chat_id: '123', text: 'Follow <error>'});
});
