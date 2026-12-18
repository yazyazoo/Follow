class TelegramClient {
  constructor({botToken, chatId, timeoutMs, fetcher = fetch}) {
    this.baseUrl = `https://api.telegram.org/bot${botToken}/`;
    this.url = this.baseUrl + 'sendMessage';
    this.chatId = chatId;
    this.timeoutMs = timeoutMs;
    this.fetcher = fetcher;
  }

  async send(message) {
    let response;
    try {
      response = await this.fetcher(this.url, {method: 'POST', headers: {'content-type': 'application/json'},
        body: JSON.stringify({chat_id: this.chatId, text: String(message), parse_mode: 'HTML',
          disable_web_page_preview: false, disable_notification: false}),
        signal: AbortSignal.timeout(this.timeoutMs)});
    } catch {
      throw new Error('telegram_unavailable');
    }
    const body = await response.json().catch(() => null);
    if (!response.ok || body?.ok !== true) throw new Error('telegram_delivery_failed');
  }

  async check() {
    const request = async url => {
      let response;
      try { response = await this.fetcher(url, {signal: AbortSignal.timeout(this.timeoutMs)}); }
      catch { throw new Error('telegram_unavailable'); }
      const body = await response.json().catch(() => null);
      if (!response.ok || body?.ok !== true) throw new Error('telegram_credentials_invalid');
    };
    await request(this.baseUrl + 'getMe');
    const chat = new URL(this.baseUrl + 'getChat');
    chat.searchParams.set('chat_id', this.chatId);
    await request(chat);
    return {bot: true, chat: true};
  }
}

module.exports = {TelegramClient};
