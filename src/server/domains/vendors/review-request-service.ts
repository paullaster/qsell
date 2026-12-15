import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { reasonCodes, users, vendorDocuments, vendorDocumentTypes, vendorEvents, vendorFiles, vendorReviewRequestFiles, vendorReviewRequests, vendors } from '@/server/db/drizzle/schema';
import { isUniqueViolation } from '@/server/domains/settings/errors';
import { FinanceError, type FinanceContext } from '@/server/domains/finance/errors';
import { has, trimToNull } from '@/lib/values';
import { buildJourney, type JourneyItem } from '@/lib/vendor-journey';
import type { VendorNotifier } from './notifier';
import { FileRejected, type VendorFileStore } from './file-store';

export const REVIEW_MESSAGE_MIN = 10;
export const REVIEW_MESSAGE_MAX = 2000;
export const REVIEW_FILES_MAX = 5;

export interface EvidenceUpload {
  originalName: string;
  data: Buffer;
}

export interface ReviewRequestRow {
  id: string;
  message: string;
  status: 'open' | 'reopened' | 'upheld';
  requestedAt: Date;
  decidedAt: Date | null;
  decisionNote: string | null;
  files: { id: string; fileName: string; sizeBytes: number }[];
}

/**
 * A vendor whose application was not accepted may ask for it to be looked at again. The buyer then reopens it (the vendor may edit and
 * send it again) or keeps the rejection, with a note. Every step is in the vendor's history and the other side is told by mail.
 */
const IS_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class VendorReviewRequestService {
  constructor(
    private readonly db: DrizzleDb,
    private readonly files: VendorFileStore,
    private readonly notify?: VendorNotifier,
  ) {}

  /** The vendor's requests, newest first. */
  async forVendor(vendorId: string): Promise<ReviewRequestRow[]> {
    const rows = await this.db
      .select({ id: vendorReviewRequests.id, message: vendorReviewRequests.message, status: vendorReviewRequests.status, requestedAt: vendorReviewRequests.requestedAt, decidedAt: vendorReviewRequests.decidedAt, decisionNote: vendorReviewRequests.decisionNote })
      .from(vendorReviewRequests)
      .where(eq(vendorReviewRequests.vendorId, vendorId))
      .orderBy(desc(vendorReviewRequests.requestedAt))
      .limit(20);
    if (rows.length === 0) return [];
    const attached = await this.db
      .select({ requestId: vendorReviewRequestFiles.requestId, id: vendorFiles.id, fileName: vendorFiles.fileName, sizeBytes: vendorFiles.sizeBytes })
      .from(vendorReviewRequestFiles)
      .innerJoin(vendorFiles, eq(vendorFiles.id, vendorReviewRequestFiles.fileId))
      .where(inArray(vendorReviewRequestFiles.requestId, rows.map((r) => r.id)))
      .orderBy(vendorFiles.createdAt);
    return rows.map((r) => ({ ...r, files: attached.filter((f) => f.requestId === r.id).map(({ id, fileName, sizeBytes }) => ({ id, fileName, sizeBytes })) }));
  }

  /** The vendor's application as it reads to the vendor: every decision with its reason, and what the vendor did in between. */
  async journey(companyId: string, vendorId: string): Promise<JourneyItem[]> {
    const events = await this.db
      .select({ id: vendorEvents.id, event: vendorEvents.event, at: vendorEvents.createdAt, reasonCode: vendorEvents.reasonCode, reasonText: vendorEvents.reasonText, data: vendorEvents.data, actorType: vendorEvents.actorType, actorId: vendorEvents.actorId })
      .from(vendorEvents)
      .where(and(eq(vendorEvents.vendorId, vendorId), inArray(vendorEvents.event, ['registered', 'created_by_staff', 'profile_submitted', 'revision_requested', 'rejected', 'review_requested', 'review_reopened', 'review_upheld', 'activated', 'document_uploaded', 'document_rejected'])))
      .orderBy(asc(vendorEvents.id));
    const codes = [...new Set(events.map((e) => e.reasonCode).filter((c): c is string => c !== null))];
    const described = codes.length === 0 ? [] : await this.db.select({ code: reasonCodes.code, description: reasonCodes.description }).from(reasonCodes).where(and(eq(reasonCodes.companyId, companyId), inArray(reasonCodes.code, codes)));
    // An actor is not always a person with an account (a system step, an imported record); only real user ids are looked up.
    const actorIds = [...new Set(events.map((e) => e.actorId).filter((id): id is string => id !== null && IS_UUID.test(id)))];
    const people = actorIds.length === 0 ? [] : await this.db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, actorIds));
    const documentIds = events.flatMap((e) => typeof e.data.documentId === 'string' && IS_UUID.test(e.data.documentId) ? [e.data.documentId] : []);
    const documents = documentIds.length === 0 ? [] : await this.db.select({ id: vendorDocuments.id, name: vendorDocumentTypes.name }).from(vendorDocuments).innerJoin(vendorDocumentTypes, eq(vendorDocumentTypes.id, vendorDocuments.documentTypeId)).where(inArray(vendorDocuments.id, documentIds));
    const typeCodes = [...new Set(events.flatMap((e) => typeof e.data.type === 'string' ? [e.data.type] : []))];
    const documentTypes = typeCodes.length === 0 ? [] : await this.db.select({ code: vendorDocumentTypes.code, name: vendorDocumentTypes.name }).from(vendorDocumentTypes).where(and(eq(vendorDocumentTypes.companyId, companyId), inArray(vendorDocumentTypes.code, typeCodes)));
    const requests = (await this.forVendor(vendorId)).reverse();
    return buildJourney(
      events.map((e) => {
        const documentName = typeof e.data.documentId === 'string' ? documents.find((d) => d.id === e.data.documentId)?.name : undefined;
        const typeName = typeof e.data.type === 'string' ? documentTypes.find((d) => d.code === e.data.type)?.name : undefined;
        const eventData = { ...e.data, ...(documentName === undefined ? {} : { documentName }), ...(typeName === undefined ? {} : { type: typeName }) };
        const vendorAction = e.event === 'review_requested' || e.event === 'document_uploaded';
        let by: string | null = null;
        if (vendorAction) by = 'the vendor';
        else if (e.actorType === 'user' && e.actorId !== null) by = people.find((p) => p.id === e.actorId)?.name ?? null;
        return { id: e.id, event: e.event, at: e.at.toISOString(), reasonText: e.reasonText, reasonLabel: described.find((d) => d.code === e.reasonCode)?.description ?? null, data: eventData, by };
      }),
      requests.map((r) => ({ message: r.message, files: r.files.map((f) => ({ id: f.id, fileName: f.fileName })) })),
    );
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

  /** The vendor asks for a second look, with up to five files as evidence. Only the owner may, only while the application stands rejected, and only one request at a time. */
  async submit(me: { companyId: string; vendorId: string; userId: string; portalRole: string }, message: string, evidence: EvidenceUpload[] = []): Promise<void> {
    const text = trimToNull(message) ?? '';
    if (text.length < REVIEW_MESSAGE_MIN) throw new FinanceError('INVALID', `Tell us what has changed or what we got wrong (at least ${String(REVIEW_MESSAGE_MIN)} characters).`);
    if (text.length > REVIEW_MESSAGE_MAX) throw new FinanceError('INVALID', `That is too long (${String(REVIEW_MESSAGE_MAX)} characters at most).`);
    if (evidence.length > REVIEW_FILES_MAX) throw new FinanceError('INVALID', `Attach ${String(REVIEW_FILES_MAX)} files at most.`);
    if (me.portalRole !== 'owner') throw new FinanceError('FORBIDDEN', 'Only the owner of the account can ask for a review.');
    // Checked before any file is kept, so a request that cannot be made leaves nothing behind.
    await this.assertMayAsk(me);
    const stored: string[] = [];
    for (const f of evidence) {
      try {
        stored.push((await this.files.put({ companyId: me.companyId, vendorId: me.vendorId, originalName: f.originalName, data: f.data, createdBy: me.userId })).id);
      } catch (error) {
        if (error instanceof FileRejected) throw new FinanceError('FILE_REJECTED', `${f.originalName}: ${error.message}`);
        throw error;
      }
    }
    try {
      await this.db.transaction(async (tx) => {
        const [v] = await tx.select({ status: vendors.status }).from(vendors).where(and(eq(vendors.companyId, me.companyId), eq(vendors.id, me.vendorId))).for('update');
        if (v?.status !== 'rejected') throw new FinanceError('NOT_REJECTED', 'Only an application that was not accepted can be sent back for review.');
        const [made] = await tx.insert(vendorReviewRequests).values({ vendorId: me.vendorId, message: text, requestedBy: me.userId }).returning({ id: vendorReviewRequests.id });
        if (made === undefined) throw new FinanceError('INVALID', 'The request could not be saved.');
        if (stored.length > 0) await tx.insert(vendorReviewRequestFiles).values(stored.map((fileId) => ({ requestId: made.id, fileId })));
        await tx.insert(vendorEvents).values({ vendorId: me.vendorId, event: 'review_requested', fromStatus: 'rejected', toStatus: 'rejected', reasonText: text, data: { files: stored.length }, actorType: 'user', actorId: me.userId, origin: { surface: 'vendor/home', action: 'request_review' } });
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw new FinanceError('ALREADY_OPEN', 'You have already asked for a review. We will reply as soon as it has been looked at.');
      throw error;
    }
    await this.notify?.reviewRequested(me.vendorId, text);
  }

  private async assertMayAsk(me: { companyId: string; vendorId: string }): Promise<void> {
    const [v] = await this.db.select({ status: vendors.status }).from(vendors).where(and(eq(vendors.companyId, me.companyId), eq(vendors.id, me.vendorId)));
    if (v?.status !== 'rejected') throw new FinanceError('NOT_REJECTED', 'Only an application that was not accepted can be sent back for review.');
    const [open] = await this.db.select({ id: vendorReviewRequests.id }).from(vendorReviewRequests).where(and(eq(vendorReviewRequests.vendorId, me.vendorId), eq(vendorReviewRequests.status, 'open'))).limit(1);
    if (open !== undefined) throw new FinanceError('ALREADY_OPEN', 'You have already asked for a review. We will reply as soon as it has been looked at.');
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
