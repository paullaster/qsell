import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { and, asc, eq, gt } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { crmConversations, crmMessages } from '@/server/db/drizzle/schema';
import { CrmError } from './contacts';
import { receiveMessage } from './inbox';
import { readSettings } from './settings';

const MAX_TEXT = 1000;
const MAX_NAME = 80;

/** What a visitor holds in their browser: an id of its own and a signature only the server can make, so nobody can read another visitor's thread by guessing an id. */
function sign(visitorId: string): string {
  const key = process.env.DATA_ENCRYPTION_KEY ?? '';
  return createHmac('sha256', key).update(`web-chat:${visitorId}`).digest('base64url').slice(0, 32);
}

export const newVisitorToken = (): string => {
  const id = randomUUID();
  return `${id}.${sign(id)}`;
};

/** The visitor id inside a token, or null when the token was not made by this server. */
export function visitorOf(token: unknown): string | null {
  if (typeof token !== 'string' || token.length > 100) return null;
  const [id, signature, extra] = token.split('.');
  if (id === undefined || signature === undefined || extra !== undefined || !/^[0-9a-f-]{36}$/i.test(id)) return null;
  const want = Buffer.from(sign(id));
  const got = Buffer.from(signature);
  return want.length === got.length && timingSafeEqual(want, got) ? id : null;
}

export interface ChatLine {
  id: number;
  from: 'visitor' | 'shop';
  text: string;
  at: string;
}

export async function chatEnabled(db: Pick<DrizzleDb, 'select'>, companyId: string): Promise<{ enabled: boolean; greeting: string | null }> {
  const s = await readSettings(db as DrizzleDb, companyId);
  return { enabled: s.webChatEnabled, greeting: s.webChatGreeting };
}

/**
 * A visitor writes. The chat must be switched on; a token that is not ours is replaced by a new visitor (the answer carries the token to
 * keep). A filled hidden field means a program, not a person, and is dropped without a word. The name is only what the visitor typed:
 * nothing is attached to a customer from here.
 */
export async function visitorWrites(db: DrizzleDb, companyId: string, input: { token: unknown; name: unknown; text: unknown; trap: unknown }): Promise<{ token: string; refused: string | null }> {
  const { enabled } = await chatEnabled(db, companyId);
  if (!enabled) throw new CrmError('The chat is not open right now.', 'CONFLICT');
  const known = visitorOf(input.token);
  const token = known === null || typeof input.token !== 'string' ? newVisitorToken() : input.token;
  const visitor = known ?? token.split('.')[0] ?? '';
  if (typeof input.trap === 'string' && input.trap.trim() !== '') return { token, refused: null };
  const text = typeof input.text === 'string' ? input.text.trim().slice(0, MAX_TEXT) : '';
  if (text === '') return { token, refused: 'Write a message first.' };
  const name = typeof input.name === 'string' ? input.name.replace(/\s+/g, ' ').trim().slice(0, MAX_NAME) : '';
  await receiveMessage(db, companyId, { channel: 'web_chat', address: visitor, displayName: name === '' ? null : name, subject: null, body: text, providerMessageId: `web:${visitor}:${randomUUID()}`, occurredAt: null });
  return { token, refused: null };
}

/** The visitor's own thread after a line they already have, oldest first. Nothing of another visitor, and only what was said in this thread. */
export async function visitorReads(db: DrizzleDb, companyId: string, token: unknown, after: number): Promise<ChatLine[]> {
  const visitor = visitorOf(token);
  if (visitor === null) return [];
  const [conv] = await db.select({ id: crmConversations.id }).from(crmConversations).where(and(eq(crmConversations.companyId, companyId), eq(crmConversations.channel, 'web_chat'), eq(crmConversations.address, visitor))).limit(1);
  if (conv === undefined) return [];
  const rows = await db.select().from(crmMessages).where(and(eq(crmMessages.conversationId, conv.id), gt(crmMessages.id, after))).orderBy(asc(crmMessages.id)).limit(100);
  return rows.filter((m) => m.status !== 'failed' && m.status !== 'queued').map((m) => ({ id: m.id, from: m.direction === 'in' ? 'visitor' : 'shop', text: m.body, at: m.occurredAt.toISOString() }));
}

/** The chat's own "sending": the words are kept, and the visitor's page fetches them. */
export const webChatSender = (): ((to: string, text: string) => Promise<{ providerMessageId: string | null }>) => () => Promise.resolve({ providerMessageId: null });
