import { and, desc, eq, sql, type SQL } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { crmCampaignSends, crmCampaigns, crmMessageTemplates } from '@/server/db/drizzle/schema';
import { decodeCursor, encodeCursor, escapeLike } from '@/server/domains/lookups/request';
import { businessTimeZone } from '@/server/kernel/numbering/business-date';
import { inQuietHours } from '@/lib/crm';
import { DEFAULT_PER_MINUTE, type Audience, type CampaignChannel, type CampaignFilter, type CampaignInput, type CampaignStatus } from '@/lib/crm-campaigns';
import { zonedInstant } from '@/lib/crm-sla';
import { CrmError } from './contacts';
import { timeOfDayIn } from './inbox';
import { readSettings } from './settings';
import { recordTimeline } from './timeline';

const PAGE = 30;
const STUCK_MINUTES = 10;

export interface CampaignRow {
  id: string;
  name: string;
  channel: CampaignChannel;
  status: CampaignStatus;
  subject: string | null;
  body: string | null;
  footer: string | null;
  whatsappTemplateId: string | null;
  whatsappTemplateName: string | null;
  whatsappParams: string[];
  audience: Audience;
  sendAt: string | null;
  audienceCount: number | null;
  queued: number;
  sent: number;
  failed: number;
  skipped: number;
  version: number;
  createdAt: string;
}

function conditions(companyId: string, f: CampaignFilter): SQL[] {
  const c: SQL[] = [eq(crmCampaigns.companyId, companyId)];
  if (f.status !== '') c.push(eq(crmCampaigns.status, f.status));
  if (f.query !== '') c.push(sql`${crmCampaigns.name} ILIKE ${`%${escapeLike(f.query)}%`}`);
  return c;
}

export async function listCampaigns(db: DrizzleDb, companyId: string, f: CampaignFilter, cursor: string | null): Promise<{ rows: CampaignRow[]; next: string | null }> {
  const after = cursor === null ? null : decodeCursor(cursor);
  const keyset = after === null ? [] : [sql`(${crmCampaigns.createdAt}, ${crmCampaigns.id}) < (${after.k}::timestamptz, ${after.id}::uuid)`];
  const found = await db
    .select({
      c: crmCampaigns,
      templateName: crmMessageTemplates.name,
      queued: sql<number>`(SELECT count(*)::int FROM crm_campaign_sends s WHERE s.campaign_id = ${crmCampaigns.id} AND s.status IN ('queued', 'sending'))`,
      sent: sql<number>`(SELECT count(*)::int FROM crm_campaign_sends s WHERE s.campaign_id = ${crmCampaigns.id} AND s.status = 'sent')`,
      failed: sql<number>`(SELECT count(*)::int FROM crm_campaign_sends s WHERE s.campaign_id = ${crmCampaigns.id} AND s.status = 'failed')`,
      skipped: sql<number>`(SELECT count(*)::int FROM crm_campaign_sends s WHERE s.campaign_id = ${crmCampaigns.id} AND s.status = 'skipped')`,
      k: sql<string>`${crmCampaigns.createdAt}::text`,
    })
    .from(crmCampaigns)
    .leftJoin(crmMessageTemplates, eq(crmMessageTemplates.id, crmCampaigns.whatsappTemplateId))
    .where(and(...conditions(companyId, f), ...keyset))
    .orderBy(desc(crmCampaigns.createdAt), desc(crmCampaigns.id))
    .limit(PAGE + 1);
  const page = found.slice(0, PAGE);
  const last = page.at(-1);
  return {
    rows: page.map(({ c, templateName, queued, sent, failed, skipped }): CampaignRow => ({ id: c.id, name: c.name, channel: c.channel as CampaignChannel, status: c.status as CampaignStatus, subject: c.subject, body: c.body, footer: c.footer, whatsappTemplateId: c.whatsappTemplateId, whatsappTemplateName: templateName, whatsappParams: c.whatsappParams, audience: c.audience, sendAt: c.sendAt?.toISOString() ?? null, audienceCount: c.audienceCount, queued, sent, failed, skipped, version: c.version, createdAt: c.createdAt.toISOString() })),
    next: found.length > PAGE && last !== undefined ? encodeCursor({ k: last.k, id: last.c.id }) : null,
  };
}

async function checkTemplate(db: Pick<DrizzleDb, 'select'>, companyId: string, input: CampaignInput): Promise<void> {
  if (input.whatsappTemplateId === null) return;
  const [t] = await db.select({ status: crmMessageTemplates.status }).from(crmMessageTemplates).where(and(eq(crmMessageTemplates.id, input.whatsappTemplateId), eq(crmMessageTemplates.companyId, companyId), eq(crmMessageTemplates.channel, 'whatsapp'))).limit(1);
  if (t?.status !== 'approved') throw new CrmError('That WhatsApp message is not approved.', 'INVALID');
}

const sendAtOf = (input: CampaignInput): Date | null => (input.sendOn === null || input.sendMinute === null ? null : new Date(zonedInstant(input.sendOn, input.sendMinute, businessTimeZone())));

export async function createCampaign(db: DrizzleDb, companyId: string, actorId: string, input: CampaignInput): Promise<string> {
  await checkTemplate(db, companyId, input);
  const [row] = await db.insert(crmCampaigns).values({ companyId, name: input.name, channel: input.channel, subject: input.subject, body: input.body, footer: input.footer, whatsappTemplateId: input.whatsappTemplateId, whatsappParams: input.whatsappParams, audience: input.audience, sendAt: sendAtOf(input), createdBy: actorId }).returning({ id: crmCampaigns.id });
  if (row === undefined) throw new Error('The campaign was not saved.');
  return row.id;
}

export async function updateCampaign(db: DrizzleDb, companyId: string, id: string, input: CampaignInput, expectedVersion: number | undefined): Promise<void> {
  await checkTemplate(db, companyId, input);
  await db.transaction(async (tx) => {
    const [c] = await tx.select().from(crmCampaigns).where(and(eq(crmCampaigns.id, id), eq(crmCampaigns.companyId, companyId))).limit(1).for('update');
    if (c === undefined) throw new CrmError('That campaign could not be found.', 'NOT_FOUND');
    if (c.status !== 'draft') throw new CrmError('A campaign that has been launched is not changed. Make a new one.', 'CONFLICT');
    if (expectedVersion !== undefined && expectedVersion !== c.version) throw new CrmError('Someone else changed this campaign. Open it again to see their changes.', 'CONFLICT');
    await tx.update(crmCampaigns).set({ name: input.name, channel: input.channel, subject: input.subject, body: input.body, footer: input.footer, whatsappTemplateId: input.whatsappTemplateId, whatsappParams: input.whatsappParams, audience: input.audience, sendAt: sendAtOf(input), version: c.version + 1, updatedAt: new Date() }).where(eq(crmCampaigns.id, id));
  });
}

// ── Who it goes to ────────────────────────────────────────────────────────

/**
 * The people a campaign would go to, as the one place that decides it: active contacts of active customers (not walk-in, not blocked) who have an
 * address on the channel, whose newest agreement on that channel (the contact's own or the customer's) is that they agreed, who have not asked to
 * stop, one for each address. The filter only narrows.
 */
function audienceSql(companyId: string, channel: CampaignChannel, a: Audience): SQL {
  const address = channel === 'email' ? sql`ct.email` : sql`ct.phone`;
  const narrow: SQL[] = [];
  if (a.accountType !== undefined) narrow.push(sql`cu.account_type = ${a.accountType}`);
  if (a.profileId !== undefined) narrow.push(sql`cu.profile_id = ${a.profileId}::uuid`);
  if (a.city !== undefined) narrow.push(sql`cu.city ILIKE ${escapeLike(a.city)}`);
  if (a.groupId !== undefined) narrow.push(sql`EXISTS (SELECT 1 FROM customer_group_members m WHERE m.customer_id = cu.id AND m.group_id = ${a.groupId}::uuid)`);
  const extra = narrow.length === 0 ? sql`` : sql` AND ${sql.join(narrow, sql` AND `)}`;
  return sql`
    SELECT ct.id AS contact_id, ct.customer_id, ct.name, ${address} AS address,
      ((SELECT k.status FROM crm_consents k WHERE k.company_id = ${companyId}::uuid AND k.customer_id = ct.customer_id AND k.channel = ${channel} AND (k.contact_id IS NULL OR k.contact_id = ct.id) ORDER BY k.recorded_at DESC, k.id DESC LIMIT 1) = 'granted') AS agreed,
      EXISTS (SELECT 1 FROM crm_conversations v WHERE v.company_id = ${companyId}::uuid AND v.channel = ${channel} AND v.address = ${address} AND v.opted_out_at IS NOT NULL) AS stopped
    FROM crm_contacts ct JOIN customers cu ON cu.id = ct.customer_id
    WHERE ct.company_id = ${companyId}::uuid AND ct.is_active AND cu.is_active AND NOT cu.is_walk_in AND cu.blocked = 'none'${extra}`;
}

export interface AudiencePreview {
  contacts: number;
  withAddress: number;
  agreed: number;
  stopped: number;
  willGo: number;
  sample: string[];
}

/** How many people it would reach, and where the rest fall away, so nobody is surprised by the number. */
export async function previewAudience(db: DrizzleDb, companyId: string, channel: CampaignChannel, audience: Audience): Promise<AudiencePreview> {
  const base = audienceSql(companyId, channel, audience);
  const rows = (await db.execute(sql`SELECT contact_id, name, address, coalesce(agreed, false) AS agreed, stopped FROM (${base}) q`)) as unknown as { contact_id: string; name: string; address: string | null; agreed: boolean; stopped: boolean }[];
  const withAddress = rows.filter((r) => r.address !== null && r.address.trim() !== '');
  const agreed = withAddress.filter((r) => r.agreed);
  const ok = agreed.filter((r) => !r.stopped);
  const unique = new Map(ok.map((r) => [r.address, r]));
  return { contacts: rows.length, withAddress: withAddress.length, agreed: agreed.length, stopped: agreed.length - ok.length, willGo: unique.size, sample: [...unique.values()].slice(0, 8).map((r) => r.name) };
}

// ── Launching ─────────────────────────────────────────────────────────────

/**
 * Fixes who a campaign goes to and queues it. It runs in the same step as the approval when one is needed. A campaign goes once: only a draft (or
 * one waiting for approval) is launched, and it is refused if nobody would receive it.
 */
export async function launchCampaign(db: DrizzleDb, companyId: string, actorId: string, id: string, now: Date = new Date()): Promise<{ audience: number }> {
  return await db.transaction(async (tx) => {
    const [c] = await tx.select().from(crmCampaigns).where(and(eq(crmCampaigns.id, id), eq(crmCampaigns.companyId, companyId))).limit(1).for('update');
    if (c === undefined) throw new CrmError('That campaign could not be found.', 'NOT_FOUND');
    if (c.status !== 'draft' && c.status !== 'awaiting_approval') throw new CrmError('This campaign has already been launched.', 'CONFLICT');
    const channel = c.channel as CampaignChannel;
    const base = audienceSql(companyId, channel, c.audience);
    const inserted = (await tx.execute(sql`
      INSERT INTO crm_campaign_sends (campaign_id, company_id, customer_id, contact_id, address, name)
      SELECT DISTINCT ON (address) ${id}::uuid, ${companyId}::uuid, customer_id, contact_id, address, name
      FROM (${base}) q WHERE address IS NOT NULL AND btrim(address) <> '' AND coalesce(agreed, false) AND NOT stopped
      ORDER BY address, contact_id
      RETURNING id`)) as unknown as unknown[];
    if (inserted.length === 0) throw new CrmError('Nobody would receive this: no one in the audience has agreed to this channel and has an address on it.', 'INVALID');
    const future = c.sendAt !== null && c.sendAt.getTime() > now.getTime();
    await tx.update(crmCampaigns).set({ status: future ? 'scheduled' : 'sending', audienceCount: inserted.length, launchedBy: actorId, launchedAt: now, version: c.version + 1, updatedAt: now }).where(eq(crmCampaigns.id, id));
    return { audience: inserted.length };
  });
}

/** What the approval does to a campaign that was refused or taken back: it is a draft again. */
export async function releaseCampaignHold(db: DrizzleDb, companyId: string, id: string): Promise<void> {
  await db.update(crmCampaigns).set({ status: 'draft', updatedAt: new Date() }).where(and(eq(crmCampaigns.id, id), eq(crmCampaigns.companyId, companyId), eq(crmCampaigns.status, 'awaiting_approval')));
}

export type Gate = <T>(args: { trigger: string; companyId: string; branchId?: string | null; requestedBy: string; amount: number; facts: Record<string, unknown>; action: string; payload: Record<string, unknown>; summary: string }, now: () => Promise<T>) => Promise<{ parked: false; value: T } | { parked: true; requestId: string; message: string }>;

/** Asks to launch. With no approval workflow set up for it the campaign launches at once; with one, it waits as "waiting for approval". */
export async function requestLaunch(db: DrizzleDb, gate: Gate, companyId: string, actorId: string, id: string): Promise<{ status: 'launched'; audience: number } | { status: 'awaiting_approval'; message: string }> {
  const [c] = await db.select().from(crmCampaigns).where(and(eq(crmCampaigns.id, id), eq(crmCampaigns.companyId, companyId))).limit(1);
  if (c === undefined) throw new CrmError('That campaign could not be found.', 'NOT_FOUND');
  if (c.status !== 'draft') throw new CrmError('Only a draft is launched.', 'CONFLICT');
  const preview = await previewAudience(db, companyId, c.channel as CampaignChannel, c.audience);
  if (preview.willGo === 0) throw new CrmError('Nobody would receive this: no one in the audience has agreed to this channel and has an address on it.', 'INVALID');
  const outcome = await gate({ trigger: 'crm_campaign.launch', companyId, requestedBy: actorId, amount: preview.willGo, facts: { channel: c.channel }, action: 'launch', payload: { campaignId: id }, summary: `Send the campaign “${c.name}” by ${c.channel === 'sms' ? 'text' : c.channel} to about ${String(preview.willGo)} people.` }, async () => await launchCampaign(db, companyId, actorId, id));
  if (outcome.parked) {
    await db.update(crmCampaigns).set({ status: 'awaiting_approval', updatedAt: new Date() }).where(and(eq(crmCampaigns.id, id), eq(crmCampaigns.status, 'draft')));
    return { status: 'awaiting_approval', message: outcome.message };
  }
  return { status: 'launched', audience: outcome.value.audience };
}

/** Stops a campaign that has been launched: what has not gone is skipped, what has gone stays. A campaign waiting for approval is taken back in My requests. */
export async function cancelCampaign(db: DrizzleDb, companyId: string, id: string): Promise<void> {
  await db.transaction(async (tx) => {
    const [c] = await tx.select().from(crmCampaigns).where(and(eq(crmCampaigns.id, id), eq(crmCampaigns.companyId, companyId))).limit(1).for('update');
    if (c === undefined) throw new CrmError('That campaign could not be found.', 'NOT_FOUND');
    if (c.status === 'awaiting_approval') throw new CrmError('This campaign is waiting for approval. Take the request back under My requests.', 'CONFLICT');
    if (c.status === 'sent' || c.status === 'cancelled') throw new CrmError('This campaign is already finished.', 'CONFLICT');
    await tx.update(crmCampaignSends).set({ status: 'skipped', reason: 'The campaign was cancelled.' }).where(and(eq(crmCampaignSends.campaignId, id), eq(crmCampaignSends.status, 'queued')));
    await tx.update(crmCampaigns).set({ status: 'cancelled', finishedAt: new Date(), version: c.version + 1, updatedAt: new Date() }).where(eq(crmCampaigns.id, id));
  });
}

// ── Sending ───────────────────────────────────────────────────────────────

export interface Recipient {
  sendId: number;
  campaign: typeof crmCampaigns.$inferSelect;
  customerId: string;
  contactId: string;
  address: string;
  name: string;
}

/** Puts one message on its way. It throws a `CrmError` with words fit to show when the message is refused, and anything else when something is wrong. */
export type Deliver = (r: Recipient) => Promise<void>;

export interface SweepOutcome {
  sent: number;
  failed: number;
  skipped: number;
  finished: number;
}

/**
 * One turn of the worker: campaigns whose time has come begin; each sending campaign has a batch (the company's pace, or 100 a minute) taken,
 * checked once more for agreement and for a request to stop, and sent. Nothing is sent inside the company's quiet hours. A message is claimed
 * before it is sent and never sent twice: one found stuck on its way is marked failed rather than tried again.
 */
export async function sendDue(db: DrizzleDb, companyId: string, deliver: Deliver, now: Date = new Date(), timeOfDay: string = timeOfDayIn(now)): Promise<SweepOutcome> {
  const out: SweepOutcome = { sent: 0, failed: 0, skipped: 0, finished: 0 };
  await db.update(crmCampaigns).set({ status: 'sending', updatedAt: now }).where(and(eq(crmCampaigns.companyId, companyId), eq(crmCampaigns.status, 'scheduled'), sql`${crmCampaigns.sendAt} <= ${now.toISOString()}::timestamptz`));
  const stale = new Date(now.getTime() - STUCK_MINUTES * 60_000);
  await db.execute(sql`UPDATE crm_campaign_sends s SET status = 'failed', reason = 'The send was interrupted, so it was not tried again. Check before sending to this person again.' FROM crm_campaigns c WHERE c.id = s.campaign_id AND c.company_id = ${companyId}::uuid AND s.status = 'sending' AND c.updated_at < ${stale.toISOString()}::timestamptz`);
  const settings = await readSettings(db, companyId);
  if (inQuietHours(timeOfDay, settings.quietFrom, settings.quietTo)) return out;
  const perRun = settings.broadcastPerMinute ?? DEFAULT_PER_MINUTE;
  const campaigns = await db.select().from(crmCampaigns).where(and(eq(crmCampaigns.companyId, companyId), eq(crmCampaigns.status, 'sending'))).orderBy(crmCampaigns.launchedAt).limit(20);
  let budget = perRun;
  for (const c of campaigns) {
    if (budget <= 0) break;
    // Claim the batch: they are marked as on their way before anything is sent, so another turn running at the same time cannot take them.
    const claimed = (await db.execute(sql`
      UPDATE crm_campaign_sends s SET status = 'sending'
      WHERE s.id IN (SELECT id FROM crm_campaign_sends WHERE campaign_id = ${c.id}::uuid AND status = 'queued' ORDER BY id LIMIT ${budget} FOR UPDATE SKIP LOCKED)
      RETURNING s.id, s.customer_id, s.contact_id, s.address, s.name`)) as unknown as { id: number; customer_id: string; contact_id: string; address: string; name: string }[];
    await db.update(crmCampaigns).set({ updatedAt: now }).where(eq(crmCampaigns.id, c.id));
    budget -= claimed.length;
    if (claimed.length > 0) {
      const allowed = new Set(
        ((await db.execute(sql`
          SELECT s.id FROM crm_campaign_sends s
          WHERE s.id = ANY(${sql.raw(`ARRAY[${claimed.map((r) => String(r.id)).join(',')}]::bigint[]`)})
            AND ((SELECT k.status FROM crm_consents k WHERE k.company_id = ${companyId}::uuid AND k.customer_id = s.customer_id AND k.channel = ${c.channel} AND (k.contact_id IS NULL OR k.contact_id = s.contact_id) ORDER BY k.recorded_at DESC, k.id DESC LIMIT 1) = 'granted')
            AND NOT EXISTS (SELECT 1 FROM crm_conversations v WHERE v.company_id = ${companyId}::uuid AND v.channel = ${c.channel} AND v.address = s.address AND v.opted_out_at IS NOT NULL)`)) as unknown as { id: number }[]).map((r) => r.id),
      );
      for (const r of claimed) {
        const id = r.id;
        if (!allowed.has(id)) {
          await db.update(crmCampaignSends).set({ status: 'skipped', reason: 'They stopped, or took back their agreement, after the campaign was launched.' }).where(eq(crmCampaignSends.id, id));
          out.skipped += 1;
          continue;
        }
        try {
          await deliver({ sendId: id, campaign: c, customerId: r.customer_id, contactId: r.contact_id, address: r.address, name: r.name });
          await db.update(crmCampaignSends).set({ status: 'sent', sentAt: new Date(), reason: null }).where(eq(crmCampaignSends.id, id));
          await recordTimeline(db, { companyId, customerId: r.customer_id, subjectType: 'campaign', subjectId: c.id, kind: 'campaign.sent', summary: `Sent the campaign “${c.name}” by ${c.channel === 'sms' ? 'text' : c.channel}`, actorId: 'system', source: c.channel });
          out.sent += 1;
        } catch (error) {
          await db.update(crmCampaignSends).set({ status: 'failed', reason: error instanceof CrmError ? error.message : 'It could not be sent.' }).where(eq(crmCampaignSends.id, id));
          if (!(error instanceof CrmError)) console.error('[crm] a campaign message could not be sent', error);
          out.failed += 1;
        }
      }
    }
    const [left] = await db.select({ n: sql<number>`count(*)::int` }).from(crmCampaignSends).where(and(eq(crmCampaignSends.campaignId, c.id), sql`${crmCampaignSends.status} IN ('queued', 'sending')`));
    if ((left?.n ?? 0) === 0) {
      await db.update(crmCampaigns).set({ status: 'sent', finishedAt: now, updatedAt: now }).where(and(eq(crmCampaigns.id, c.id), eq(crmCampaigns.status, 'sending')));
      out.finished += 1;
    }
  }
  return out;
}

export interface Problem {
  name: string;
  address: string;
  status: string;
  reason: string | null;
}

/** The people a campaign did not reach, with the reason, for the person who sent it. */
export async function campaignProblems(db: DrizzleDb, companyId: string, id: string): Promise<Problem[]> {
  const rows = await db.select({ name: crmCampaignSends.name, address: crmCampaignSends.address, status: crmCampaignSends.status, reason: crmCampaignSends.reason }).from(crmCampaignSends).where(and(eq(crmCampaignSends.campaignId, id), eq(crmCampaignSends.companyId, companyId), sql`${crmCampaignSends.status} IN ('failed', 'skipped')`)).orderBy(crmCampaignSends.id).limit(100);
  return rows;
}
