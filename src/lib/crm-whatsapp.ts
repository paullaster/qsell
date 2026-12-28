/**
 * WhatsApp (Meta Cloud API), pure: what a webhook post holds, the 24-hour window, and template wording. Nothing here talks to Meta.
 */
import { trimToNull } from '@/lib/values';
import { internationalPhone } from '@/lib/sms-providers';
import type { Checked } from '@/lib/crm';

/** Meta lets a business write freely only within this long of the customer's last message; after it only an approved template may be sent. It is Meta's rule, not ours. */
export const WINDOW_HOURS = 24;
export const withinWindow = (lastInboundAt: Date | null, now: Date): boolean => lastInboundAt !== null && now.getTime() - lastInboundAt.getTime() < WINDOW_HOURS * 3_600_000;

export interface WaMessage {
  providerMessageId: string;
  /** International form, +254… */
  address: string;
  displayName: string | null;
  at: Date | null;
  kind: 'text' | 'image' | 'other';
  /** The words, or a line saying what kind of thing was sent when it carried none. */
  body: string;
  /** For a picture: Meta's id for the media, to be fetched and kept. */
  mediaId: string | null;
  mime: string | null;
}

export interface WaStatus {
  providerMessageId: string;
  status: 'sent' | 'delivered' | 'read' | 'failed';
  error: string | null;
}

const obj = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {});
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const str = (v: unknown, max = 4000): string => (typeof v === 'string' ? v.slice(0, max) : '');

const OTHER_WORDS: Record<string, string> = { audio: 'A voice message was sent', document: 'A document was sent', video: 'A video was sent', sticker: 'A sticker was sent', location: 'A location was sent', contacts: 'A contact card was sent', reaction: 'A reaction was sent' };

/** Reads one WhatsApp webhook post into the messages and delivery reports it holds, for one phone number id. Anything it cannot read is skipped. */
export function parseWebhook(raw: unknown, phoneNumberId: string): { messages: WaMessage[]; statuses: WaStatus[] } {
  const out = { messages: [] as WaMessage[], statuses: [] as WaStatus[] };
  for (const entry of list(obj(raw).entry)) {
    for (const change of list(obj(entry).changes)) {
      const value = obj(obj(change).value);
      if (str(obj(value.metadata).phone_number_id, 40) !== phoneNumberId) continue;
      const names = new Map(list(value.contacts).map((c) => [str(obj(c).wa_id, 30), trimToNull(str(obj(obj(c).profile).name, 120))]));
      for (const m of list(value.messages)) {
        const msg = obj(m);
        const id = str(msg.id, 200);
        const from = internationalPhone(`+${str(msg.from, 30).replace(/\D/g, '')}`);
        if (id === '' || from === null) continue;
        const seconds = Number(str(msg.timestamp, 12));
        const at = Number.isFinite(seconds) && seconds > 0 && seconds * 1000 < Date.now() + 5 * 60_000 ? new Date(seconds * 1000) : null;
        const type = str(msg.type, 30);
        const base = { providerMessageId: id, address: from, displayName: names.get(str(msg.from, 30)) ?? null, at };
        if (type === 'text') {
          const body = str(obj(msg.text).body);
          if (body.trim() !== '') out.messages.push({ ...base, kind: 'text', body, mediaId: null, mime: null });
        } else if (type === 'image') {
          const image = obj(msg.image);
          const caption = trimToNull(str(image.caption, 1000));
          out.messages.push({ ...base, kind: 'image', body: caption ?? 'A picture was sent', mediaId: str(image.id, 200) === '' ? null : str(image.id, 200), mime: trimToNull(str(image.mime_type, 80)) });
        } else if (type === 'button' || type === 'interactive') {
          const button = trimToNull(str(obj(msg.button).text, 400)) ?? trimToNull(str(obj(obj(msg.interactive).button_reply).title, 400)) ?? trimToNull(str(obj(obj(msg.interactive).list_reply).title, 400));
          if (button !== null) out.messages.push({ ...base, kind: 'text', body: button, mediaId: null, mime: null });
        } else {
          out.messages.push({ ...base, kind: 'other', body: OTHER_WORDS[type] ?? 'A message of a kind we cannot show was sent', mediaId: null, mime: null });
        }
      }
      for (const s of list(value.statuses)) {
        const st = obj(s);
        const id = str(st.id, 200);
        const status = str(st.status, 20);
        if (id === '' || !['sent', 'delivered', 'read', 'failed'].includes(status)) continue;
        const error = status === 'failed' ? (trimToNull(str(obj(list(st.errors)[0]).title, 300)) ?? 'WhatsApp could not deliver the message.') : null;
        out.statuses.push({ providerMessageId: id, status: status as WaStatus['status'], error });
      }
    }
  }
  return out;
}

/** How many values a template's words take: the highest {{n}} in it. */
export const templateParamCount = (body: string): number => [...body.matchAll(/\{\{(\d{1,2})\}\}/g)].reduce((n, m) => Math.max(n, Number(m[1])), 0);

/** The words a template reads as once its values are in. */
export const renderTemplate = (body: string, params: readonly string[]): string => body.replace(/\{\{(\d{1,2})\}\}/g, (_, n: string) => params[Number(n) - 1] ?? '');

export function readTemplateChoice(raw: unknown, body: string): Checked<{ params: string[] }> {
  const i = obj(raw);
  const want = templateParamCount(body);
  const params = list(i.params).map((p) => str(p, 200).trim());
  if (params.length < want || params.slice(0, want).some((p) => p === '')) return { ok: false, error: want === 1 ? 'Fill in the value this message needs.' : `Fill in the ${String(want)} values this message needs.` };
  return { ok: true, value: { params: params.slice(0, want) } };
}

/** Meta's status words, in ours. */
export const templateStatusOf = (status: string): 'approved' | 'pending' | 'rejected' | 'other' => {
  const s = status.toUpperCase();
  if (s === 'APPROVED') return 'approved';
  if (s === 'PENDING' || s === 'IN_APPEAL') return 'pending';
  return s === 'REJECTED' ? 'rejected' : 'other';
};

/** The order messages move through; a late report never takes a message back. */
export const STATUS_RANK = { queued: 0, sent: 1, delivered: 2, read: 3, failed: 4 } as const;
const rank = (status: string): number => (Object.hasOwn(STATUS_RANK, status) ? STATUS_RANK[status as keyof typeof STATUS_RANK] : 99);
export const canAdvance = (from: string, to: string): boolean => (from === 'failed' || to === 'failed' ? from !== 'read' && from !== 'delivered' : rank(to) > rank(from));
