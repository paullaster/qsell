import { auditedFetcher } from '@/server/kernel/call-audit';

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

const TIMEOUT_MS = 15_000;

/** A call that did not work, with words safe to show: never the provider's raw answer, a token or an internal error. */
export class SocialError extends Error {
  constructor(
    message: string,
    readonly retry: boolean,
  ) {
    super(message);
    this.name = 'SocialError';
  }
}

async function call(fetchFn: Fetch, label: string, url: string, init: RequestInit, words: (status: number, body: unknown) => SocialError): Promise<unknown> {
  let response: Response;
  try {
    response = await fetchFn(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    throw new SocialError(`${label} could not be reached. Try again in a moment.`, true);
  }
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) throw words(response.status, body);
  return body;
}

// ── Telegram ──────────────────────────────────────────────────────────────

function telegramWords(status: number, body: unknown): SocialError {
  const code = Number((body as { error_code?: unknown } | null)?.error_code ?? status);
  if (code === 401) return new SocialError('Telegram did not accept the saved bot token. Check it in the Telegram settings.', false);
  if (code === 403) return new SocialError('This person has blocked the bot or has not started it, so nothing can be sent to them.', false);
  if (code === 400) return new SocialError('Telegram refused the message.', false);
  if (code === 429) return new SocialError('Telegram is limiting how fast messages are sent. Try again in a moment.', true);
  return code >= 500 ? new SocialError('Telegram had a problem. Try again in a moment.', true) : new SocialError('Telegram refused the request.', false);
}

/** Telegram's Bot API. Only its fixed host is called; the bot token travels in the address Telegram requires, which is never logged by this code. */
export class TelegramBot {
  constructor(
    private readonly token: string,
    private readonly fetchFn: Fetch = (url, init) => auditedFetcher('telegram')(url, init),
  ) {}

  private async api(method: string, payload: Record<string, unknown>): Promise<{ result?: unknown } | null> {
    return (await call(this.fetchFn, 'Telegram', `https://api.telegram.org/bot${this.token}/${method}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }, telegramWords)) as { result?: unknown } | null;
  }

  async getMe(): Promise<string> {
    const r = await this.api('getMe', {});
    const bot = r?.result as { username?: string; first_name?: string } | undefined;
    return bot?.username === undefined ? (bot?.first_name ?? 'the bot') : `@${bot.username}`;
  }

  async sendText(chatId: string, text: string): Promise<{ providerMessageId: string | null }> {
    const r = await this.api('sendMessage', { chat_id: chatId, text });
    const id = (r?.result as { message_id?: number } | undefined)?.message_id;
    return { providerMessageId: id === undefined ? null : `${chatId}:${String(id)}` };
  }

  /** Tells Telegram where to post updates, and the secret it must send back in a header so a post can be told from a forgery. */
  async setWebhook(url: string, secretToken: string): Promise<void> {
    await this.api('setWebhook', { url, secret_token: secretToken, allowed_updates: ['message'] });
  }
}

// ── Messenger and Instagram ───────────────────────────────────────────────

function metaWords(status: number, body: unknown): SocialError {
  const code = Number(((body as { error?: { code?: unknown } } | null)?.error?.code) ?? Number.NaN);
  if (code === 190) return new SocialError('Meta did not accept the saved access token. Make a new one in Meta and save it here.', false);
  if (code === 10 || code === 200) return new SocialError('The access token is not allowed to send messages. Check its permissions in Meta.', false);
  if (code === 551) return new SocialError('This person is not available to message right now.', false);
  if (code === 613 || code === 4 || code === 17 || status === 429) return new SocialError('Meta is limiting how fast messages are sent. Try again in a moment.', true);
  if (code === 10900 || code === 2534022) return new SocialError('More than 24 hours have passed since this person wrote, so a reply is no longer allowed.', false);
  if (status === 401 || status === 403) return new SocialError('Meta did not accept the saved credentials. Check them in the settings.', false);
  return status >= 500 ? new SocialError('Meta had a problem. Try again in a moment.', true) : new SocialError('Meta refused the message.', false);
}

/** Facebook Messenger and Instagram direct messages through the Graph API, with a Page (or account) access token. */
export class MetaSocial {
  constructor(
    private readonly label: string,
    private readonly apiVersion: string,
    private readonly accessToken: string,
    private readonly fetchFn: Fetch = (url, init) => auditedFetcher('meta-social')(url, init),
  ) {}

  private async graph(path: string, init: RequestInit = {}): Promise<unknown> {
    return await call(this.fetchFn, this.label, `https://graph.facebook.com/${this.apiVersion}/${path}`, { ...init, headers: { Authorization: `Bearer ${this.accessToken}`, 'Content-Type': 'application/json' } }, metaWords);
  }

  async whoAmI(): Promise<string> {
    const r = (await this.graph('me?fields=name,username')) as { name?: string; username?: string } | null;
    return r?.name ?? r?.username ?? 'the account';
  }

  async sendText(recipientId: string, text: string): Promise<{ providerMessageId: string | null }> {
    const r = (await this.graph('me/messages', { method: 'POST', body: JSON.stringify({ recipient: { id: recipientId }, messaging_type: 'RESPONSE', message: { text } }) })) as { message_id?: string } | null;
    return { providerMessageId: r?.message_id ?? null };
  }
}
