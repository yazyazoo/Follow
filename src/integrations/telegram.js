class TelegramClient {
  constructor({botToken, chatId, timeoutMs, fetcher = fetch}) {
    this.url = `https://api.telegram.org/bot${botToken}/sendMessage`;
    this.chatId = chatId;
    this.timeoutMs = timeoutMs;
    this.fetcher = fetcher;
  }

  async send(message) {
    let response;
    try {
      response = await this.fetcher(this.url, {method: 'POST', headers: {'content-type': 'application/json'},
        body: JSON.stringify({chat_id: this.chatId, text: String(message)}),
        signal: AbortSignal.timeout(this.timeoutMs)});
    } catch {
      throw new Error('telegram_unavailable');
    }
    const body = await response.json().catch(() => null);
    if (!response.ok || body?.ok !== true) throw new Error('telegram_delivery_failed');
  }
}

module.exports = {TelegramClient};
