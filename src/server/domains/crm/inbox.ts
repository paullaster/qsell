import { createHash, randomBytes } from 'node:crypto';
import { and, desc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { crmCases, crmConsents, crmMessageAttachments, crmMessageTemplates, crmContacts, crmConversations, crmInboundAddresses, crmMessages, customers } from '@/server/db/drizzle/schema';
import { decodeCursor, encodeCursor, escapeLike } from '@/server/domains/lookups/request';
import { inQuietHours, type CrmChannel } from '@/lib/crm';
import { META_WINDOW_HOURS, replyAllowed } from '@/lib/crm-social';
import { WINDOW_HOURS, renderTemplate, templateParamCount, withinWindow } from '@/lib/crm-whatsapp';
import { INBOX_CHANNELS, isStopMessage, normalizeAddress, type InboundMessage, type InboxChannel, type InboxFilter } from '@/lib/crm-inbox';
import type { CaseChannel } from '@/lib/crm-cases';
import { CrmError } from './contacts';
import { addCaseNote, createCase, type AssignNumber } from './cases';
import { createLead, ownerNames, type Viewer } from './leads';
import { businessTimeZone } from '@/server/kernel/numbering/business-date';
import { readSettings } from './settings';
import { recordTimeline } from './timeline';

const PAGE = 30;
const START_WORDS = new Set(['start', 'unstop', 'yes']);
/** The time of day in the business time zone, `HH:MM`. */
export const timeOfDayIn = (now: Date, tz: string = businessTimeZone()): string => new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(now);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** How a message goes out on a channel. The caller supplies these (a provider, a mail server); this module knows only the shape. */
export interface Senders {
  sms?: (to: string, text: string) => Promise<{ providerMessageId: string | null }>;
  /** WhatsApp: free words inside the 24-hour window, an approved template outside it. */
  whatsapp?: (to: string, what: { text: string } | { template: { name: string; language: string; params: readonly string[] } }) => Promise<{ providerMessageId: string | null }>;
  email?: (to: string, subject: string, message: string, agent: string) => Promise<{ providerMessageId: string | null }>;
  /** Channels that send plain words: Telegram, Messenger, Instagram, and web chat (where "sending" is keeping the words for the visitor's page to fetch). */
  telegram?: (to: string, text: string) => Promise<{ providerMessageId: string | null }>;
  messenger?: (to: string, text: string) => Promise<{ providerMessageId: string | null }>;
  instagram?: (to: string, text: string) => Promise<{ providerMessageId: string | null }>;
  web_chat?: (to: string, text: string) => Promise<{ providerMessageId: string | null }>;
}

/** A send that failed, with words safe to show. */
export class SendRefused extends Error {
  override name = 'SendRefused';
}

export interface ConversationRow {
  id: string;
  channel: InboxChannel;
  address: string;
  displayName: string | null;
  subject: string | null;
  customerId: string | null;
  customerName: string | null;
  contactId: string | null;
  leadId: string | null;
  caseId: string | null;
  caseNumber: string | null;
  status: 'open' | 'closed';
  assignedTo: string | null;
  assignedName: string | null;
  lastMessageAt: string;
  lastBody: string | null;
  lastDirection: 'in' | 'out' | null;
  unread: number;
  optedOut: boolean;
  /** Whether free words may be sent now. Always true outside WhatsApp, which limits them to a day after the customer's last message. */
  windowOpen: boolean;
  version: number;
}

// ── Coming in ─────────────────────────────────────────────────────────────

export interface ReceiveResult {
  conversationId: string;
  duplicate: boolean;
  /** The id of the message that was kept, when it was not a duplicate. */
  messageId: number | null;
  stopped: boolean;
  restarted: boolean;
}

/**
 * Takes in one message from a provider. A message the provider sent twice is kept once. The sender's thread is found or made by channel
 * and address and is not attached to any customer here: a person does that. A STOP text closes the door on the thread (and withdraws
 * the agreement of the customer it is attached to); START opens it again.
 */
export async function receiveMessage(db: DrizzleDb, companyId: string, m: InboundMessage, now: Date = new Date()): Promise<ReceiveResult> {
  const stop = (m.channel === 'sms' || m.channel === 'whatsapp') && isStopMessage(m.body);
  const start = (m.channel === 'sms' || m.channel === 'whatsapp') && START_WORDS.has(m.body.trim().toLowerCase().replace(/[.!]+$/, ''));
  const result = await db.transaction(async (tx) => {
    await tx.insert(crmConversations).values({ companyId, channel: m.channel, address: m.address, displayName: m.displayName, subject: m.subject }).onConflictDoNothing();
    const [conv] = await tx.select().from(crmConversations).where(and(eq(crmConversations.companyId, companyId), eq(crmConversations.channel, m.channel), eq(crmConversations.address, m.address))).limit(1).for('update');
    if (conv === undefined) throw new Error('The thread was not found after it was made.');
    const at = m.occurredAt ?? now;
    const added = await tx.insert(crmMessages).values({ companyId, conversationId: conv.id, channel: m.channel, direction: 'in', body: m.body, providerMessageId: m.providerMessageId, status: 'received', kind: m.kind ?? 'text', occurredAt: at }).onConflictDoNothing().returning({ id: crmMessages.id });
    if (added[0] === undefined) return { conv, duplicate: true, messageId: null as number | null, caseId: null as string | null };
    await tx.update(crmConversations).set({
      status: 'open',
      lastMessageAt: at > conv.lastMessageAt ? at : conv.lastMessageAt,
      lastInboundAt: at,
      unread: conv.unread + 1,
      displayName: conv.displayName ?? m.displayName,
      subject: conv.subject ?? m.subject,
      optedOutAt: optOutAfter(stop, start, now, conv.optedOutAt),
      version: conv.version + 1,
    }).where(eq(crmConversations.id, conv.id));
    // The agreement of an attached customer follows what they said; an unattached thread keeps the closed door on the thread itself.
    if ((stop || start) && conv.customerId !== null) {
      const channel: CrmChannel = m.channel === 'whatsapp' ? 'whatsapp' : 'sms';
      await tx.insert(crmConsents).values({ companyId, customerId: conv.customerId, contactId: conv.contactId, channel, status: stop ? 'withdrawn' : 'granted', source: 'customer_reply', evidence: stop ? 'Replied to stop messages' : 'Replied to start messages', recordedBy: 'system' });
      await recordTimeline(tx, { companyId, customerId: conv.customerId, subjectType: 'consent', subjectId: conv.id, kind: stop ? 'consent.withdrawn' : 'consent.granted', summary: stop ? `Withdrew agreement to ${INBOX_CHANNELS[m.channel]} by replying STOP` : `Agreed to ${INBOX_CHANNELS[m.channel]} again by replying`, actorId: 'system', source: m.channel });
    }
    return { conv, duplicate: false, messageId: added[0].id, caseId: conv.caseId };
  });
  // Words on a conversation that has a case are written on the case too, so its clock and its history see them; a closed case does not take them.
  if (!result.duplicate && result.caseId !== null && !stop && !start) {
    await addCaseNote(db, companyId, 'system', result.caseId, { direction: 'in', channel: m.channel === 'sms' || m.channel === 'email' || m.channel === 'whatsapp' ? m.channel : null, body: m.body }).catch((error: unknown) => {
      if (!(error instanceof CrmError)) throw error;
    });
  }
  return { conversationId: result.conv.id, duplicate: result.duplicate, messageId: result.messageId, stopped: stop, restarted: start };
}

// ── Going out ─────────────────────────────────────────────────────────────

async function latestConsent(db: Pick<DrizzleDb, 'select'>, companyId: string, customerId: string, channel: CrmChannel): Promise<boolean> {
  const [row] = await db.select({ status: crmConsents.status }).from(crmConsents).where(and(eq(crmConsents.companyId, companyId), eq(crmConsents.customerId, customerId), eq(crmConsents.channel, channel))).orderBy(desc(crmConsents.recordedAt), desc(crmConsents.id)).limit(1);
  return row?.status === 'granted';
}

/** Whether the thread is shut to messages afterwards: STOP shuts it, START opens it, anything else leaves it as it was. */
const optOutAfter = (stop: boolean, start: boolean, now: Date, before: Date | null): Date | null => {
  if (stop) return now;
  return start ? null : before;
};

const channelOfCase = (c: InboxChannel): CaseChannel => {
  if (c === 'sms' || c === 'email' || c === 'whatsapp') return c;
  return c === 'web_chat' ? 'web' : 'staff';
};

/**
 * Sends a reply. A reply to someone who wrote to us is always allowed, unless they asked us to stop. Writing first needs the customer's
 * agreement on that channel and keeps out of the company's quiet hours. A failed send is recorded as failed, with words that are safe to show.
 */
export async function sendReply(db: DrizzleDb, senders: Senders, companyId: string, actor: { id: string; name: string }, conversationId: string, body: string, subject: string | null, now: Date = new Date(), timeOfDay: string = timeOfDayIn(now), template: { id: string; params: readonly string[] } | null = null): Promise<{ messageId: number; status: 'sent' | 'failed'; error: string | null }> {
  const [conv] = await db.select().from(crmConversations).where(and(eq(crmConversations.id, conversationId), eq(crmConversations.companyId, companyId))).limit(1);
  if (conv === undefined) throw new CrmError('That conversation could not be found.', 'NOT_FOUND');
  if (conv.optedOutAt !== null) throw new CrmError('This person asked for no more messages. Nothing is sent until they ask again.', 'CONFLICT');
  const channel = conv.channel as InboxChannel;
  const smsSend = senders.sms;
  const emailSend = senders.email;
  const waSend = senders.whatsapp;
  let deliver: () => Promise<{ providerMessageId: string | null }>;
  let words = body;
  let kind: 'text' | 'template' = 'text';
  if (channel === 'whatsapp' && waSend !== undefined) {
    if (withinWindow(conv.lastInboundAt, now)) deliver = () => waSend(conv.address, { text: body });
    else {
      if (template === null) throw new CrmError(`More than ${String(WINDOW_HOURS)} hours have passed since they wrote, or they have not written. Only an approved message template can be sent now. Choose one.`, 'CONFLICT');
      const [t] = await db.select().from(crmMessageTemplates).where(and(eq(crmMessageTemplates.id, template.id), eq(crmMessageTemplates.companyId, companyId), eq(crmMessageTemplates.channel, 'whatsapp'))).limit(1);
      if (t?.status !== 'approved') throw new CrmError('That message template is not approved by WhatsApp.', 'INVALID');
      const params = template.params.slice(0, templateParamCount(t.body)).map((p) => p.trim());
      if (params.length < templateParamCount(t.body) || params.some((p) => p === '')) throw new CrmError('Fill in every value the template needs.', 'INVALID');
      words = renderTemplate(t.body, params);
      kind = 'template';
      deliver = () => waSend(conv.address, { template: { name: t.name, language: t.language, params } });
    }
  } else if (channel === 'sms' && smsSend !== undefined) deliver = () => smsSend(conv.address, body);
  else if ((channel === 'telegram' || channel === 'messenger' || channel === 'instagram' || channel === 'web_chat') && senders[channel] !== undefined) {
    const plain = senders[channel];
    if (!replyAllowed(channel, conv.lastInboundAt, now)) throw new CrmError(`More than ${String(META_WINDOW_HOURS)} hours have passed since they wrote, so ${INBOX_CHANNELS[channel]} no longer allows a reply.`, 'CONFLICT');
    deliver = () => (plain as NonNullable<typeof plain>)(conv.address, body);
  }
  else if (channel === 'email' && emailSend !== undefined) deliver = () => emailSend(conv.address, subject ?? conv.subject ?? 'Your message', body, actor.name);
  else throw new CrmError(`${INBOX_CHANNELS[channel]} is not connected for sending yet.`, 'CONFLICT');
  // Someone who has written to us can be answered. (WhatsApp adds its own limit on how long after their last message.)
  const wroteFirst = conv.lastInboundAt !== null;
  // These channels only let a business answer: the person has to write first.
  if (!wroteFirst && (channel === 'telegram' || channel === 'messenger' || channel === 'instagram' || channel === 'web_chat')) throw new CrmError(`On ${INBOX_CHANNELS[channel]} the person has to write to you first.`, 'CONFLICT');
  if (!wroteFirst) {
    if (conv.customerId === null) throw new CrmError('Attach this thread to a customer before writing first.', 'CONFLICT');
    const crmChannel: CrmChannel = ({ email: 'email', whatsapp: 'whatsapp' } as Partial<Record<InboxChannel, CrmChannel>>)[channel] ?? 'sms';
    if (!(await latestConsent(db, companyId, conv.customerId, crmChannel))) throw new CrmError(`This customer has not agreed to ${INBOX_CHANNELS[channel]} messages. Record their agreement first, or reply when they write to you.`, 'CONFLICT');
    const settings = await readSettings(db, companyId);
    if (inQuietHours(timeOfDay, settings.quietFrom, settings.quietTo)) throw new CrmError('It is within the quiet hours. Messages that start a conversation wait until they are over.', 'CONFLICT');
  }
  const [row] = await db.insert(crmMessages).values({ companyId, conversationId, channel, direction: 'out', body: words, kind, status: 'queued', sentBy: actor.id, occurredAt: now }).returning({ id: crmMessages.id });
  if (row === undefined) throw new Error('The message was not saved.');
  let status: 'sent' | 'failed' = 'sent';
  let error: string | null = null;
  let providerId: string | null = null;
  try {
    providerId = (await deliver()).providerMessageId;
  } catch (e) {
    status = 'failed';
    error = e instanceof SendRefused ? e.message : 'The message could not be sent. Try again in a moment.';
  }
  await db.transaction(async (tx) => {
    await tx.update(crmMessages).set({ status, error, providerMessageId: providerId }).where(eq(crmMessages.id, row.id));
    if (status === 'sent') {
      await tx.update(crmConversations).set({ lastMessageAt: now, unread: 0, status: 'open', assignedTo: conv.assignedTo ?? actor.id, version: sql`${crmConversations.version} + 1` }).where(eq(crmConversations.id, conversationId));
      if (conv.customerId !== null) await recordTimeline(tx, { companyId, customerId: conv.customerId, subjectType: 'conversation', subjectId: conversationId, kind: 'conversation.replied', summary: `${actor.name} wrote to the customer by ${INBOX_CHANNELS[channel]}`, actorId: actor.id, source: channel });
    }
  });
  if (status === 'sent' && conv.caseId !== null) {
    await addCaseNote(db, companyId, actor.id, conv.caseId, { direction: 'out', channel: channelOfCase(channel) === 'staff' || channelOfCase(channel) === 'web' ? null : channelOfCase(channel), body: words }).catch((e: unknown) => {
      if (!(e instanceof CrmError)) throw e;
    });
  }
  return { messageId: row.id, status, error };
}

// ── Looking ───────────────────────────────────────────────────────────────

function conditions(companyId: string, f: InboxFilter, v: Viewer): SQL[] {
  const c: SQL[] = [eq(crmConversations.companyId, companyId)];
  if (v.scope === 'own' && !v.canSeeAll) c.push(sql`(${crmConversations.assignedTo} IS NULL OR ${crmConversations.assignedTo} = ${v.userId})`);
  if (f.status !== '') c.push(eq(crmConversations.status, f.status));
  if (f.channel !== '') c.push(eq(crmConversations.channel, f.channel));
  if (f.who === 'me') c.push(eq(crmConversations.assignedTo, v.userId));
  if (f.who === 'none') c.push(sql`${crmConversations.assignedTo} IS NULL`);
  if (f.who === 'unlinked') c.push(sql`${crmConversations.customerId} IS NULL`);
  if (f.unread) c.push(sql`${crmConversations.unread} > 0`);
  if (f.query !== '') c.push(sql`((coalesce(${crmConversations.address}, '') || ' ' || coalesce(${crmConversations.displayName}, '') || ' ' || coalesce(${crmConversations.subject}, '')) ILIKE ${`%${escapeLike(f.query)}%`})`);
  return c;
}

export async function listConversations(db: DrizzleDb, companyId: string, f: InboxFilter, v: Viewer, cursor: string | null): Promise<{ rows: ConversationRow[]; next: string | null }> {
  const asc = f.sort === 'oldest';
  const after = cursor === null ? null : decodeCursor(cursor);
  const keyset = after === null ? [] : [sql`(${crmConversations.lastMessageAt}, ${crmConversations.id}) ${asc ? sql`>` : sql`<`} (${after.k}::timestamptz, ${after.id}::uuid)`];
  const found = await db
    .select({
      c: crmConversations,
      customerName: customers.name,
      caseNumber: crmCases.number,
      last: sql<string | null>`(SELECT m.body FROM crm_messages m WHERE m.conversation_id = ${crmConversations.id} ORDER BY m.id DESC LIMIT 1)`,
      lastDirection: sql<string | null>`(SELECT m.direction FROM crm_messages m WHERE m.conversation_id = ${crmConversations.id} ORDER BY m.id DESC LIMIT 1)`,
      key: sql<string>`${crmConversations.lastMessageAt}::text`,
    })
    .from(crmConversations)
    .leftJoin(customers, eq(customers.id, crmConversations.customerId))
    .leftJoin(crmCases, eq(crmCases.id, crmConversations.caseId))
    .where(and(...conditions(companyId, f, v), ...keyset))
    .orderBy(asc ? sql`${crmConversations.lastMessageAt} ASC, ${crmConversations.id} ASC` : sql`${crmConversations.lastMessageAt} DESC, ${crmConversations.id} DESC`)
    .limit(PAGE + 1);
  const page = found.slice(0, PAGE);
  const names = await ownerNames(db, page.map((r) => r.c.assignedTo));
  const last = page.at(-1);
  return {
    rows: page.map((r): ConversationRow => ({ id: r.c.id, channel: r.c.channel as InboxChannel, address: r.c.address, displayName: r.c.displayName, subject: r.c.subject, customerId: r.c.customerId, customerName: r.customerName, contactId: r.c.contactId, leadId: r.c.leadId, caseId: r.c.caseId, caseNumber: r.caseNumber, status: r.c.status as 'open' | 'closed', assignedTo: r.c.assignedTo, assignedName: r.c.assignedTo === null ? null : (names.get(r.c.assignedTo) ?? null), lastMessageAt: r.c.lastMessageAt.toISOString(), lastBody: r.last, lastDirection: r.lastDirection as 'in' | 'out' | null, unread: r.c.unread, optedOut: r.c.optedOutAt !== null, windowOpen: r.c.channel !== 'whatsapp' || withinWindow(r.c.lastInboundAt, new Date()), version: r.c.version })),
    next: found.length > PAGE && last !== undefined ? encodeCursor({ k: last.key, id: last.c.id }) : null,
  };
}

export async function inboxTotals(db: DrizzleDb, companyId: string, f: InboxFilter, v: Viewer): Promise<{ count: number; unread: number; unassigned: number; unlinked: number }> {
  const [row] = await db
    .select({
      count: sql<number>`count(*)::int`,
      unread: sql<number>`count(*) FILTER (WHERE ${crmConversations.unread} > 0)::int`,
      unassigned: sql<number>`count(*) FILTER (WHERE ${crmConversations.assignedTo} IS NULL AND ${crmConversations.status} = 'open')::int`,
      unlinked: sql<number>`count(*) FILTER (WHERE ${crmConversations.customerId} IS NULL AND ${crmConversations.status} = 'open')::int`,
    })
    .from(crmConversations)
    .where(and(...conditions(companyId, f, v)));
  return { count: row?.count ?? 0, unread: row?.unread ?? 0, unassigned: row?.unassigned ?? 0, unlinked: row?.unlinked ?? 0 };
}

export interface MessageView {
  id: number;
  direction: 'in' | 'out';
  body: string;
  status: string;
  error: string | null;
  sentByName: string | null;
  occurredAt: string;
  /** How many pictures came with it, kept through the media module. */
  pictures: number;
}

/** The newest messages of a thread (newest first), and opening it marks it read. */
export async function openConversation(db: DrizzleDb, companyId: string, id: string, v: Viewer): Promise<{ messages: MessageView[] }> {
  const [conv] = await db.select().from(crmConversations).where(and(eq(crmConversations.id, id), eq(crmConversations.companyId, companyId))).limit(1);
  if (conv === undefined || (v.scope === 'own' && !v.canSeeAll && conv.assignedTo !== null && conv.assignedTo !== v.userId)) throw new CrmError('That conversation could not be found.', 'NOT_FOUND');
  const rows = await db.select().from(crmMessages).where(eq(crmMessages.conversationId, id)).orderBy(desc(crmMessages.id)).limit(200);
  const names = await ownerNames(db, rows.map((r) => r.sentBy));
  const kept = rows.length === 0 ? [] : await db.select({ messageId: crmMessageAttachments.messageId, n: sql<number>`count(*)::int` }).from(crmMessageAttachments).where(inArray(crmMessageAttachments.messageId, rows.map((r) => r.id))).groupBy(crmMessageAttachments.messageId);
  const pictures = new Map(kept.map((k) => [k.messageId, k.n]));
  if (conv.unread > 0) await db.update(crmConversations).set({ unread: 0 }).where(eq(crmConversations.id, id));
  return { messages: rows.map((r) => ({ id: r.id, direction: r.direction as 'in' | 'out', body: r.body, status: r.status, error: r.error, sentByName: r.sentBy === null ? null : (names.get(r.sentBy) ?? null), occurredAt: r.occurredAt.toISOString(), pictures: pictures.get(r.id) ?? 0 })) };
}

// ── Working a thread ──────────────────────────────────────────────────────

async function convOf(db: Pick<DrizzleDb, 'select'>, companyId: string, id: string) {
  const [c] = await db.select().from(crmConversations).where(and(eq(crmConversations.id, id), eq(crmConversations.companyId, companyId))).limit(1);
  if (c === undefined) throw new CrmError('That conversation could not be found.', 'NOT_FOUND');
  return c;
}

/** Attaches a thread to a customer the person chose, by id, and optionally to one of that customer's contacts. */
export async function attachConversation(db: DrizzleDb, companyId: string, actorId: string, id: string, customerId: string, contactId: string | null): Promise<void> {
  await db.transaction(async (tx) => {
    const c = await convOf(tx, companyId, id);
    const [customer] = await tx.select({ name: customers.name }).from(customers).where(and(eq(customers.id, customerId), eq(customers.companyId, companyId))).limit(1);
    if (customer === undefined) throw new CrmError('That customer could not be found.', 'NOT_FOUND');
    if (contactId !== null) {
      const [ct] = await tx.select({ customerId: crmContacts.customerId }).from(crmContacts).where(and(eq(crmContacts.id, contactId), eq(crmContacts.companyId, companyId))).limit(1);
      if (ct?.customerId !== customerId) throw new CrmError('That contact does not belong to this customer.', 'NOT_FOUND');
    }
    if (c.caseId !== null && c.customerId !== null && c.customerId !== customerId) throw new CrmError('This thread has a case for another customer. Leave it with that customer.', 'CONFLICT');
    await tx.update(crmConversations).set({ customerId, contactId, version: c.version + 1 }).where(eq(crmConversations.id, id));
    await recordTimeline(tx, { companyId, customerId, subjectType: 'conversation', subjectId: id, kind: 'conversation.attached', summary: `A ${INBOX_CHANNELS[c.channel as InboxChannel]} thread with ${c.displayName ?? c.address} was attached`, actorId });
  });
}

/** Opens a thread to a contact of a customer, on the channel they can be reached by. Writing first still needs their agreement. */
export async function startFromContact(db: DrizzleDb, companyId: string, actorId: string, contactId: string, channel: InboxChannel): Promise<string> {
  if (channel !== 'sms' && channel !== 'email' && channel !== 'whatsapp') throw new CrmError(`A conversation on ${INBOX_CHANNELS[channel]} starts when the person writes to you.`, 'CONFLICT');
  const [ct] = await db.select().from(crmContacts).where(and(eq(crmContacts.id, contactId), eq(crmContacts.companyId, companyId))).limit(1);
  if (ct?.isActive !== true) throw new CrmError('That contact could not be found.', 'NOT_FOUND');
  const raw = channel === 'email' ? ct.email : ct.phone;
  const address = raw === null ? null : normalizeAddress(channel, raw);
  if (address === null) throw new CrmError(`This person has no ${channel === 'email' ? 'email address' : 'phone number'} on record.`, 'INVALID');
  await db.insert(crmConversations).values({ companyId, channel, address, displayName: ct.name, customerId: ct.customerId, contactId: ct.id, assignedTo: actorId }).onConflictDoNothing();
  const [c] = await db.select().from(crmConversations).where(and(eq(crmConversations.companyId, companyId), eq(crmConversations.channel, channel), eq(crmConversations.address, address))).limit(1);
  if (c === undefined) throw new Error('The thread was not found after it was made.');
  if (c.customerId === null) await db.update(crmConversations).set({ customerId: ct.customerId, contactId: ct.id }).where(eq(crmConversations.id, c.id));
  else if (c.customerId !== ct.customerId) throw new CrmError('That number or address belongs to a thread already attached to another customer.', 'CONFLICT');
  return c.id;
}

export async function assignConversations(db: DrizzleDb, companyId: string, ids: string[], ownerId: string | null): Promise<number> {
  const list = ids.filter((i) => UUID.test(i)).slice(0, 500);
  if (list.length === 0) throw new CrmError('Choose at least one conversation.');
  const moved = await db.update(crmConversations).set({ assignedTo: ownerId, version: sql`${crmConversations.version} + 1` }).where(and(eq(crmConversations.companyId, companyId), inArray(crmConversations.id, list))).returning({ id: crmConversations.id });
  return moved.length;
}

export async function setConversationOpen(db: DrizzleDb, companyId: string, id: string, open: boolean): Promise<void> {
  await convOf(db, companyId, id);
  await db.update(crmConversations).set({ status: open ? 'open' : 'closed', version: sql`${crmConversations.version} + 1` }).where(eq(crmConversations.id, id));
}

/** Makes a case from a thread attached to a customer. The case is about what the person last wrote, and the thread then feeds the case. */
export async function makeCaseFromConversation(db: DrizzleDb, assign: AssignNumber, companyId: string, actorId: string, id: string, input: { typeId: string; subject: string | null }): Promise<{ caseId: string; number: string }> {
  const c = await convOf(db, companyId, id);
  if (c.caseId !== null) throw new CrmError('This thread already has a case.', 'CONFLICT');
  if (c.customerId === null) throw new CrmError('Attach this thread to a customer before opening a case.', 'CONFLICT');
  const [last] = await db.select().from(crmMessages).where(and(eq(crmMessages.conversationId, id), eq(crmMessages.direction, 'in'))).orderBy(desc(crmMessages.id)).limit(1);
  const subject = input.subject ?? c.subject ?? (last === undefined ? `${INBOX_CHANNELS[c.channel as InboxChannel]} from ${c.displayName ?? c.address}` : last.body.replace(/\s+/g, ' ').slice(0, 120));
  const made = await createCase(db, assign, companyId, actorId, { customerId: c.customerId, contactId: c.contactId, subject, description: last?.body ?? null, typeId: input.typeId, priorityId: null, queueId: null, channel: channelOfCase(c.channel as InboxChannel), orderId: null, productId: null, takeIt: true });
  await db.update(crmConversations).set({ caseId: made.id, version: sql`${crmConversations.version} + 1` }).where(eq(crmConversations.id, id));
  if (last !== undefined) await addCaseNote(db, companyId, actorId, made.id, { direction: 'in', channel: c.channel === 'sms' || c.channel === 'email' || c.channel === 'whatsapp' ? c.channel : null, body: last.body });
  return { caseId: made.id, number: made.number };
}

/** Makes a lead of a thread nobody has attached to a customer. A phone or email a lead or customer already holds is refused and named. */
export async function makeLeadFromConversation(db: DrizzleDb, companyId: string, actorId: string, id: string): Promise<{ leadId: string }> {
  const c = await convOf(db, companyId, id);
  if (c.customerId !== null) throw new CrmError('This thread is already attached to a customer.', 'CONFLICT');
  if (c.leadId !== null) throw new CrmError('This thread already has a lead.', 'CONFLICT');
  const isEmail = c.channel === 'email';
  const lead = await createLead(db, companyId, actorId, { name: c.displayName ?? c.address, businessName: null, phone: isEmail ? null : c.address, email: isEmail ? c.address : null, sourceId: null, interest: null, notes: null }, actorId);
  await db.update(crmConversations).set({ leadId: lead.id, version: sql`${crmConversations.version} + 1` }).where(eq(crmConversations.id, id));
  return { leadId: lead.id };
}

// ── The address a provider posts to ───────────────────────────────────────

const hash = (secret: string): string => createHash('sha256').update(secret).digest('hex');

/** Makes (or replaces) the secret for a channel's incoming address. The secret is returned once and only its fingerprint is kept. */
export async function createInboundAddress(db: DrizzleDb, companyId: string, actorId: string, channel: InboxChannel): Promise<{ secret: string; hint: string }> {
  const secret = randomBytes(24).toString('base64url');
  const hint = secret.slice(-4);
  await db.insert(crmInboundAddresses).values({ companyId, channel, secretHash: hash(secret), hint, createdBy: actorId }).onConflictDoUpdate({ target: [crmInboundAddresses.companyId, crmInboundAddresses.channel], set: { secretHash: hash(secret), hint, isActive: true, createdBy: actorId, createdAt: new Date() } });
  return { secret, hint };
}

export async function setInboundActive(db: DrizzleDb, companyId: string, channel: InboxChannel, active: boolean): Promise<void> {
  await db.update(crmInboundAddresses).set({ isActive: active }).where(and(eq(crmInboundAddresses.companyId, companyId), eq(crmInboundAddresses.channel, channel)));
}

export async function listInboundAddresses(db: DrizzleDb, companyId: string): Promise<{ channel: InboxChannel; hint: string; isActive: boolean; createdAt: string }[]> {
  const rows = await db.select().from(crmInboundAddresses).where(eq(crmInboundAddresses.companyId, companyId));
  return rows.map((r) => ({ channel: r.channel as InboxChannel, hint: r.hint, isActive: r.isActive, createdAt: r.createdAt.toISOString() }));
}

/** The company a secret address belongs to, for the channel it was made for. A wrong secret, another channel's secret and a stopped address all give nothing. */
export async function companyForSecret(db: DrizzleDb, channel: InboxChannel, secret: string): Promise<string | null> {
  if (secret.length < 16 || secret.length > 100) return null;
  const [row] = await db.select({ companyId: crmInboundAddresses.companyId }).from(crmInboundAddresses).where(and(eq(crmInboundAddresses.secretHash, hash(secret)), eq(crmInboundAddresses.channel, channel), eq(crmInboundAddresses.isActive, true))).limit(1);
  return row?.companyId ?? null;
}
