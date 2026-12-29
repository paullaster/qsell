'use server';

import { canPermission } from '@/server/domains/access-control/guard';
import { getContainer } from '@/server/di/container';
import { run } from '@/server/domains/finance/action-runner';
import { FinanceError } from '@/server/domains/finance/errors';
import { fromCents } from '@/server/domains/finance/domain/receivables';
import { checkVendorCreation, type VendorCreation } from '@/lib/vendor-forms';
import { has } from '@/lib/values';
import { uuidsOf } from '@/lib/uuid';
import { users, vendorDocumentTypes, vendorDocuments } from '@/server/db/drizzle/schema';
import { and, eq, inArray } from 'drizzle-orm';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface Cursor {
  createdAt: string;
  id: string;
}

const cursorOf = (value: unknown): Cursor | null => {
  if (typeof value !== 'object' || value === null) return null;
  const { createdAt, id } = value as Record<string, unknown>;
  return typeof createdAt === 'string' && typeof id === 'string' && UUID.test(id) && createdAt.length <= 40 ? { createdAt, id } : null;
};

const VIEW_FILTERS = ['blocked'] as const;

export async function listVendorsAction(filter: { q?: string; status?: string; view?: string; before?: Cursor | null } = {}) {
  return run('vendors:read', { surface: 'vendors', action: 'list' }, async (ctx) => {
    const page = await getContainer().vendors.list(ctx.companyId, {
      q: typeof filter.q === 'string' ? filter.q.slice(0, 100) : undefined,
      status: typeof filter.status === 'string' ? filter.status : undefined,
      ...(filter.view === VIEW_FILTERS[0] ? { blocked: true } : {}),
      before: cursorOf(filter.before),
    });
    const [create, suspend, block, archive, remove, exp] = await Promise.all([
      canPermission('vendors:create'),
      canPermission('vendors:suspend'),
      canPermission('vendors:block'),
      canPermission('vendors:archive'),
      canPermission('vendors:delete'),
      canPermission('reports:export'),
    ]);
    return {
      rows: page.rows.map((v) => ({
        id: v.id,
        number: v.number,
        legalName: v.legalName,
        tradingName: v.tradingName,
        email: v.email,
        phone: v.phone,
        status: v.status,
        block: v.block,
        createdByStaff: v.createdByStaff,
        createdAt: v.createdAt.toISOString(),
      })),
      next: page.next,
      can: { create, suspend, block, archive, delete: remove, export: exp },
    };
  });
}

/** Figures over everything the search matches (the status filter is left out so the tiles show the whole picture). */
export async function vendorTotalsAction(filter: { q?: string } = {}) {
  return run('vendors:read', { surface: 'vendors', action: 'totals' }, async (ctx) => {
    return await getContainer().vendors.counts(ctx.companyId, { q: typeof filter.q === 'string' ? filter.q.slice(0, 100) : undefined });
  });
}

export async function vendorDetailAction(id: string) {
  return run('vendors:read', { surface: 'vendors', action: 'view' }, async (ctx) => {
    const container = getContainer();
    const found = await container.vendors.get(ctx.companyId, id);
    if (found === null) throw new FinanceError('NOT_FOUND', 'That vendor does not exist.');
    await container.vendorLifecycle.ensureReasons(ctx.companyId);
    const canLedger = await canPermission('vendor_ledger:read');
    const balances = canLedger ? await container.finance.vendorLedger.balances(ctx.companyId, id) : [];
    const v = found.vendor;
    // Who did each thing: a step the system or a tool took names itself by a word, not by a person's id, and is left out of the lookup.
    const actorIds = uuidsOf(found.events.map((e) => e.actorId));
    const actors = actorIds.length === 0 ? [] : await container.db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, actorIds));
    const documentIds = found.events.flatMap((e) => typeof e.data.documentId === 'string' ? [e.data.documentId] : []);
    const documents = documentIds.length === 0 ? [] : await container.db.select({ id: vendorDocuments.id, name: vendorDocumentTypes.name }).from(vendorDocuments).innerJoin(vendorDocumentTypes, eq(vendorDocumentTypes.id, vendorDocuments.documentTypeId)).where(inArray(vendorDocuments.id, documentIds));
    const typeCodes = [...new Set(found.events.flatMap((e) => typeof e.data.type === 'string' ? [e.data.type] : []))];
    const documentTypes = typeCodes.length === 0 ? [] : await container.db.select({ code: vendorDocumentTypes.code, name: vendorDocumentTypes.name }).from(vendorDocumentTypes).where(and(eq(vendorDocumentTypes.companyId, ctx.companyId), inArray(vendorDocumentTypes.code, typeCodes)));
    const [standing, canSuspend, canBlock, canArchive, canInvite, canDelete] = await Promise.all([
      container.vendorLifecycle.standing(ctx.companyId, id),
      canPermission('vendors:suspend'),
      canPermission('vendors:block'),
      canPermission('vendors:archive'),
      canPermission('vendors:invite'),
      canPermission('vendors:delete'),
    ]);
    return {
      standing,
      can: { suspend: canSuspend, block: canBlock, archive: canArchive, delete: canDelete, invite: canInvite },
      vendor: {
        id: v.id,
        number: v.number,
        status: v.status,
        block: v.block,
        vendorType: v.vendorType,
        legalName: v.legalName,
        tradingName: v.tradingName,
        taxId: v.taxId,
        vatNo: v.vatNo,
        registrationNo: v.registrationNo,
        country: v.country,
        email: v.email,
        phone: v.phone,
        paymentTermDays: v.paymentTermDays,
        currency: v.currency,
        approvedExpenseVendor: v.approvedExpenseVendor,
        createdByStaff: v.createdByStaff,
        notes: v.notes,
        createdAt: v.createdAt.toISOString(),
      },
      postingGroup: found.postingGroup,
      portalUsers: await container.vendorInvitations.team(id),
      balances: balances.map((b) => ({ currency: b.currency, owed: fromCents(b.cents) })),
      canSeeLedger: canLedger,
      events: found.events.map((e) => {
        const docName = typeof e.data.documentId === 'string' ? documents.find((d) => d.id === e.data.documentId)?.name : undefined;
        const typeName = typeof e.data.type === 'string' ? documentTypes.find((d) => d.code === e.data.type)?.name ?? null : null;
        let by: string | null;
        if (e.actorType === 'user') by = actors.find((a) => a.id === e.actorId)?.name ?? null;
        else by = e.actorType === 'job' ? 'Automatic check' : 'System';
        const labels: Record<string, string> = {
          registered: 'Vendor account created', created_by_staff: 'Vendor added by the buyer', profile_submitted: 'Profile sent for review',
          review_started: 'Review started', revision_requested: 'Changes requested', rejected: 'Application rejected', activated: 'Vendor approved',
          review_requested: 'The vendor asked for a second look', review_reopened: 'Application reopened', review_upheld: 'Rejection upheld',
          document_uploaded: `Document uploaded${typeName === null ? '' : `: ${typeName}`}`,
          document_rejected: `Document rejected${docName === undefined ? '' : `: ${docName}`}`,
          document_verified: `Document accepted${docName === undefined ? '' : `: ${docName}`}`,
          document_expired: 'Document expired', document_expiry_reminder: 'Expiry reminder sent',
        };
        const title = labels[e.event] ?? (e.toStatus === null ? 'Vendor record updated' : `Vendor status changed to ${e.toStatus.replace(/_/g, ' ')}`);
        let tone: 'bad' | 'good' | 'info' | 'neutral' = 'neutral';
        if (e.event.includes('reject') || e.event.includes('upheld')) tone = 'bad';
        else if (e.event === 'activated' || e.event === 'review_reopened') tone = 'good';
        else if (e.event.includes('submitted') || e.event.includes('requested')) tone = 'info';
        if (e.actorType === 'user' && (e.event === 'review_requested' || e.event === 'document_uploaded')) by = 'the vendor';
        return { id: String(e.id), at: e.createdAt.toISOString(), title, tone, detail: null, quote: e.reasonText, by };
      }),
    };
  });
}

/** Adds a vendor on the company's behalf. It is active at once only for a person who may do that and asked for it. */
export async function createVendorAction(form: VendorCreation, activate: boolean) {
  return run('vendors:create', { surface: 'vendors/new', action: 'create' }, async (ctx) => {
    const problems = checkVendorCreation(form);
    const first = Object.values(problems)[0];
    if (has(first)) throw new FinanceError('INVALID', first);
    const mayActivate = activate && (await canPermission('vendors:create_active'));
    if (activate && !mayActivate) throw new FinanceError('NOT_ALLOWED', 'You may add a vendor, but not make it active without the vendor review.');
    return await getContainer().vendors.createByStaff(ctx, form, mayActivate);
  }, ['/admin/vendors']);
}
