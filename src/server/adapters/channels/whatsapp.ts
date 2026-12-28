import { auditedFetcher } from '@/server/kernel/call-audit';

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

const GRAPH = 'https://graph.facebook.com';
const TIMEOUT_MS = 15_000;
const MAX_MEDIA_BYTES = 12 * 1024 * 1024;
/** Where Meta serves media from. A media address anywhere else is refused, so a crafted answer cannot make the server fetch an arbitrary address. */
const MEDIA_HOSTS = /(^|\.)(fbsbx\.com|facebook\.com|fbcdn\.net|whatsapp\.net|whatsapp\.com)$/i;

/** A call that did not work, with words that are safe to show: never Meta's raw answer, a token or an internal error. `retry` says whether trying again could help. */
export class WhatsAppError extends Error {
  constructor(
    message: string,
    readonly retry: boolean,
    readonly outsideWindow = false,
  ) {
    super(message);
    this.name = 'WhatsAppError';
  }
}

/** What Meta's error codes mean for the person. */
const CODES: Record<number, [string, boolean, boolean?]> = {
  190: ['WhatsApp did not accept the saved access token. Make a new one in Meta and save it in the WhatsApp settings.', false],
  10: ['The access token is not allowed to send messages. Check its permissions in Meta.', false],
  100: ['WhatsApp refused something in the message.', false],
  131030: ['That number is not on the list of numbers this WhatsApp number may message while it is in test mode.', false],
  131026: ['The message could not be delivered. The number may not be on WhatsApp.', false],
  131047: ['More than 24 hours have passed since the customer wrote. Send an approved message template instead.', false, true],
  131051: ['WhatsApp does not support that kind of message.', false],
  131056: ['Too many messages to this person from this number. Try again later.', true],
  130429: ['WhatsApp is limiting how fast messages are sent. Try again in a moment.', true],
  132000: ['The template needs a different number of values.', false],
  132001: ['That message template does not exist, or is not approved in that language.', false],
};

function failure(status: number, body: unknown): WhatsAppError {
  const code = Number(((body as { error?: { code?: unknown } } | null)?.error?.code) ?? Number.NaN);
  const known = CODES[code];
  if (known !== undefined) return new WhatsAppError(known[0], known[1], known[2] === true);
  if (status === 401 || status === 403) return new WhatsAppError('WhatsApp did not accept the saved credentials. Check them in the WhatsApp settings.', false);
  if (status === 429) return new WhatsAppError('WhatsApp is limiting how fast messages are sent. Try again in a moment.', true);
  if (status >= 500) return new WhatsAppError('WhatsApp had a problem. Try again in a moment.', true);
  return new WhatsAppError('WhatsApp refused the request.', false);
}

export interface WhatsAppSettings {
  phoneNumberId: string;
  businessAccountId: string;
  apiVersion: string;
}

export interface ProviderTemplate {
  name: string;
  language: string;
  status: string;
  category: string | null;
  body: string;
}

/** Meta's WhatsApp Cloud API. Only the fixed Graph host is called, with a time limit and no redirects. */
export class WhatsAppCloud {
  constructor(
    private readonly settings: WhatsAppSettings,
    private readonly accessToken: string,
    private readonly fetchFn: Fetch = (url, init) => auditedFetcher('whatsapp')(url, init),
  ) {}

  private async call(path: string, init: RequestInit = {}): Promise<unknown> {
    let response: Response;
    try {
      response = await this.fetchFn(`${GRAPH}/${this.settings.apiVersion}/${path}`, { ...init, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS), headers: { Authorization: `Bearer ${this.accessToken}`, 'Content-Type': 'application/json', ...(init.headers as Record<string, string> | undefined) } });
    } catch {
      throw new WhatsAppError('WhatsApp could not be reached. Try again in a moment.', true);
    }
    const body: unknown = await response.json().catch(() => null);
    if (!response.ok) throw failure(response.status, body);
    return body;
  }

  private async post(payload: Record<string, unknown>): Promise<{ providerMessageId: string | null }> {
    const body = (await this.call(`${this.settings.phoneNumberId}/messages`, { method: 'POST', body: JSON.stringify({ messaging_product: 'whatsapp', ...payload }) })) as { messages?: { id?: string }[] } | null;
    return { providerMessageId: body?.messages?.[0]?.id ?? null };
  }

  /** `to` is in international form, +254… ; WhatsApp wants the digits only. */
  async sendText(to: string, text: string): Promise<{ providerMessageId: string | null }> {
    return await this.post({ to: to.replace(/\D/g, ''), type: 'text', text: { body: text, preview_url: false } });
  }

  async sendTemplate(to: string, t: { name: string; language: string; params: readonly string[] }): Promise<{ providerMessageId: string | null }> {
    return await this.post({ to: to.replace(/\D/g, ''), type: 'template', template: { name: t.name, language: { code: t.language }, ...(t.params.length === 0 ? {} : { components: [{ type: 'body', parameters: t.params.map((text) => ({ type: 'text', text })) }] }) } });
  }

  /** Who the number is, as a way of proving the saved credentials work. Nothing is sent. */
  async verifiedName(): Promise<string> {
    const body = (await this.call(`${this.settings.phoneNumberId}?fields=verified_name,display_phone_number`)) as { verified_name?: string; display_phone_number?: string } | null;
    return body?.verified_name ?? body?.display_phone_number ?? 'the number';
  }

  async listTemplates(): Promise<ProviderTemplate[]> {
    const out: ProviderTemplate[] = [];
    let path: string | null = `${this.settings.businessAccountId}/message_templates?limit=100&fields=name,language,status,category,components`;
    for (let page = 0; page < 10 && path !== null; page += 1) {
      const body = (await this.call(path)) as { data?: { name?: string; language?: string; status?: string; category?: string; components?: { type?: string; text?: string }[] }[]; paging?: { next?: string } } | null;
      for (const t of body?.data ?? []) {
        const text = t.components?.find((c) => c.type === 'BODY')?.text;
        if (typeof t.name === 'string' && typeof t.language === 'string' && typeof text === 'string') out.push({ name: t.name, language: t.language, status: t.status ?? 'UNKNOWN', category: t.category ?? null, body: text });
      }
      const next = body?.paging?.next;
      // The next page is asked for through the same fixed host and version, never by following an address Meta hands back.
      path = typeof next === 'string' && next.includes('after=') ? `${this.settings.businessAccountId}/message_templates?limit=100&fields=name,language,status,category,components&after=${encodeURIComponent(new URL(next).searchParams.get('after') ?? '')}` : null;
    }
    return out;
  }

  /** A picture a customer sent: Meta's media id turned into its bytes, from a Meta address only, within a size limit. */
  async fetchMedia(mediaId: string): Promise<{ data: Buffer; mime: string }> {
    const meta = (await this.call(encodeURIComponent(mediaId))) as { url?: string; mime_type?: string } | null;
    let address: URL;
    try {
      address = new URL(meta?.url ?? '');
    } catch {
      throw new WhatsAppError('WhatsApp did not give an address for the picture.', true);
    }
    if (address.protocol !== 'https:' || !MEDIA_HOSTS.test(address.hostname)) throw new WhatsAppError('WhatsApp gave an address for the picture that is not one of its own.', false);
    let response: Response;
    try {
      response = await this.fetchFn(address.toString(), { redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS), headers: { Authorization: `Bearer ${this.accessToken}` } });
    } catch {
      throw new WhatsAppError('The picture could not be fetched from WhatsApp.', true);
    }
    if (!response.ok) throw failure(response.status, null);
    const data = Buffer.from(await response.arrayBuffer());
    if (data.byteLength > MAX_MEDIA_BYTES) throw new WhatsAppError('The picture is larger than the limit.', false);
    return { data, mime: meta?.mime_type ?? 'application/octet-stream' };
  }
}
