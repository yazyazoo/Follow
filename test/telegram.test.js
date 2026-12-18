const assert = require('node:assert/strict');
const test = require('node:test');

test('Telegram sends one escaped HTML message with the TCS Follow options', async () => {
  const calls = [];
  const {TelegramClient} = require('../src/integrations/telegram');
  const client = new TelegramClient({botToken: 'secret', chatId: '123', timeoutMs: 1000,
    fetcher: async (url, options) => { calls.push({url, body: JSON.parse(options.body)});
      return {ok: true, json: async () => ({ok: true})}; }});
  await client.send('Follow <error>');
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].body, {chat_id: '123', text: 'Follow <error>', parse_mode: 'HTML',
    disable_web_page_preview: false, disable_notification: false});
});

test('Telegram validates bot and chat credentials without sending a message', async () => {
  const methods = [];
  const {TelegramClient} = require('../src/integrations/telegram');
  const client = new TelegramClient({botToken: 'secret', chatId: '123', timeoutMs: 1000,
    fetcher: async url => { methods.push(new URL(url).pathname.split('/').pop());
      return {ok: true, json: async () => ({ok: true, result: {id: 1}})}; }});
  assert.deepEqual(await client.check(), {bot: true, chat: true});
  assert.deepEqual(methods, ['getMe', 'getChat']);
});
