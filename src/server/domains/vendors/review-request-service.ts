import { and, desc, eq, inArray } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { vendorEvents, vendorReviewRequests, vendors } from '@/server/db/drizzle/schema';
import { isUniqueViolation } from '@/server/domains/settings/errors';
import { FinanceError, type FinanceContext } from '@/server/domains/finance/errors';
import { has, trimToNull } from '@/lib/values';
import type { VendorNotifier } from './notifier';

export const REVIEW_MESSAGE_MIN = 10;
export const REVIEW_MESSAGE_MAX = 2000;

export interface ReviewRequestRow {
  id: string;
  message: string;
  status: 'open' | 'reopened' | 'upheld';
  requestedAt: Date;
  decidedAt: Date | null;
  decisionNote: string | null;
}

/**
 * A vendor whose application was not accepted may ask for it to be looked at again. The buyer then reopens it (the vendor may edit and
 * send it again) or keeps the rejection, with a note. Every step is in the vendor's history and the other side is told by mail.
 */
export class VendorReviewRequestService {
  constructor(
    private readonly db: DrizzleDb,
    private readonly notify?: VendorNotifier,
  ) {}

  /** The vendor's requests, newest first. */
  async forVendor(vendorId: string): Promise<ReviewRequestRow[]> {
    return await this.db
      .select({ id: vendorReviewRequests.id, message: vendorReviewRequests.message, status: vendorReviewRequests.status, requestedAt: vendorReviewRequests.requestedAt, decidedAt: vendorReviewRequests.decidedAt, decisionNote: vendorReviewRequests.decisionNote })
      .from(vendorReviewRequests)
      .where(eq(vendorReviewRequests.vendorId, vendorId))
      .orderBy(desc(vendorReviewRequests.requestedAt))
      .limit(20);
  }

  /** The vendors (of this company) that have a request waiting, for the review queue. */
  async openFor(companyId: string, vendorIds: string[]): Promise<Set<string>> {
    if (vendorIds.length === 0) return new Set();
    const rows = await this.db
      .select({ vendorId: vendorReviewRequests.vendorId })
      .from(vendorReviewRequests)
      .innerJoin(vendors, eq(vendors.id, vendorReviewRequests.vendorId))
      .where(and(eq(vendors.companyId, companyId), inArray(vendorReviewRequests.vendorId, vendorIds), eq(vendorReviewRequests.status, 'open')));
    return new Set(rows.map((r) => r.vendorId));
  }

  /** The vendor asks for a second look. Only the owner may, only while the application stands rejected, and only one request at a time. */
  async submit(me: { companyId: string; vendorId: string; userId: string; portalRole: string }, message: string): Promise<void> {
    const text = trimToNull(message) ?? '';
    if (text.length < REVIEW_MESSAGE_MIN) throw new FinanceError('INVALID', `Tell us what has changed or what we got wrong (at least ${String(REVIEW_MESSAGE_MIN)} characters).`);
    if (text.length > REVIEW_MESSAGE_MAX) throw new FinanceError('INVALID', `That is too long (${String(REVIEW_MESSAGE_MAX)} characters at most).`);
    if (me.portalRole !== 'owner') throw new FinanceError('FORBIDDEN', 'Only the owner of the account can ask for a review.');
    try {
      await this.db.transaction(async (tx) => {
        const [v] = await tx.select({ status: vendors.status }).from(vendors).where(and(eq(vendors.companyId, me.companyId), eq(vendors.id, me.vendorId))).for('update');
        if (v?.status !== 'rejected') throw new FinanceError('NOT_REJECTED', 'Only an application that was not accepted can be sent back for review.');
        await tx.insert(vendorReviewRequests).values({ vendorId: me.vendorId, message: text, requestedBy: me.userId });
        await tx.insert(vendorEvents).values({ vendorId: me.vendorId, event: 'review_requested', fromStatus: 'rejected', toStatus: 'rejected', reasonText: text, actorType: 'user', actorId: me.userId, origin: { surface: 'vendor/home', action: 'request_review' } });
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw new FinanceError('ALREADY_OPEN', 'You have already asked for a review. We will reply as soon as it has been looked at.');
      throw error;
    }
    await this.notify?.reviewRequested(me.vendorId, text);
  }

  /** The buyer's answer: reopen the application, or keep the rejection (which needs a note saying why). */
  async decide(ctx: FinanceContext, vendorId: string, requestId: string, outcome: 'reopen' | 'uphold', note: string): Promise<void> {
    const text = trimToNull(note);
    if (outcome === 'uphold' && !has(text)) throw new FinanceError('NOTE_REQUIRED', 'Tell the vendor why the decision stands.');
    if (text !== null && text.length > 1000) throw new FinanceError('INVALID', 'That note is too long (1000 characters at most).');
    await this.db.transaction(async (tx) => {
      const [v] = await tx.select({ status: vendors.status }).from(vendors).where(and(eq(vendors.companyId, ctx.companyId), eq(vendors.id, vendorId))).for('update');
      if (v === undefined) throw new FinanceError('NOT_FOUND', 'That vendor does not exist.');
      const [req] = await tx.select().from(vendorReviewRequests).where(and(eq(vendorReviewRequests.id, requestId), eq(vendorReviewRequests.vendorId, vendorId))).for('update');
      if (req?.status !== 'open') throw new FinanceError('NOT_OPEN', 'This request has already been answered.');
      if (v.status !== 'rejected') throw new FinanceError('NOT_REJECTED', 'This application is no longer rejected.');
      const to = outcome === 'reopen' ? 'revision_requested' : 'rejected';
      await tx.update(vendorReviewRequests).set({ status: outcome === 'reopen' ? 'reopened' : 'upheld', decidedBy: ctx.actor.id, decidedAt: new Date(), decisionNote: text }).where(eq(vendorReviewRequests.id, requestId));
      if (outcome === 'reopen') await tx.update(vendors).set({ status: 'revision_requested', updatedAt: new Date() }).where(eq(vendors.id, vendorId));
      await tx.insert(vendorEvents).values({ vendorId, event: outcome === 'reopen' ? 'review_reopened' : 'review_upheld', fromStatus: 'rejected', toStatus: to, reasonText: text, actorType: ctx.actor.type, actorId: ctx.actor.id, origin: ctx.origin });
    });
    if (outcome === 'reopen') await this.notify?.reviewReopened(vendorId, text ?? '');
    else await this.notify?.reviewUpheld(vendorId, text ?? '');
  }
}
