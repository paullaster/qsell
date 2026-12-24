import { and, eq } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { purchaseOrders, supplierInvoices, type PurchaseOrderStatus } from '@/server/db/drizzle/schema';
import { FinanceError, type FinanceContext } from '@/server/domains/finance/errors';
import type { PortalActor } from './profile-service';
import type { SupplierInvoicePortalService } from './invoice-portal-service';

/** Orders an invoice can be recorded against: sent to the vendor, not yet fully invoiced or finished. */
const INVOICEABLE: PurchaseOrderStatus[] = ['sent', 'confirmed', 'partially_received', 'received', 'partially_invoiced'];

/**
 * A staff member recording a supplier invoice on a vendor's behalf, from the paper or the file the vendor sent. It is the same draft the vendor would have
 * written (the same lines, the same checks), but it belongs to the company until it is recorded, and when it is it lands as Submitted like a vendor's own:
 * another person picks it up, links the goods, checks it and approves it. The company and the person come from the session; the vendor from the invoice.
 */
export class SupplierInvoiceEntryService {
  constructor(
    private readonly db: DrizzleDb,
    private readonly portal: SupplierInvoicePortalService,
  ) {}

  private staffOf(ctx: FinanceContext): string {
    if (ctx.actor.id === null) throw new FinanceError('FORBIDDEN', 'Sign in again to record an invoice.');
    return ctx.actor.id;
  }

  /** The vendor's side of the invoice as this person acts on it: the vendor of the invoice, never one named by the request. */
  async actorFor(ctx: FinanceContext, invoiceId: string): Promise<PortalActor> {
    const staffId = this.staffOf(ctx);
    const [inv] = await this.db.select({ vendorId: supplierInvoices.vendorId }).from(supplierInvoices).where(and(eq(supplierInvoices.id, invoiceId), eq(supplierInvoices.companyId, ctx.companyId)));
    if (inv === undefined) throw new FinanceError('NOT_FOUND', 'That invoice does not exist.');
    return { vendorId: inv.vendorId, userId: staffId, portalRole: 'owner', staffId };
  }

  /** Starts the draft: every line of the order that arrived and is not invoiced yet, at the order's price. The vendor is the order's own. */
  async start(ctx: FinanceContext, input: { poId: string; vendorInvoiceNo: string }): Promise<{ id: string }> {
    const staffId = this.staffOf(ctx);
    const [po] = await this.db
      .select({ vendorId: purchaseOrders.vendorId, status: purchaseOrders.status })
      .from(purchaseOrders)
      .where(and(eq(purchaseOrders.id, input.poId), eq(purchaseOrders.companyId, ctx.companyId)));
    if (po === undefined) throw new FinanceError('NOT_FOUND', 'That order does not exist.');
    if (!INVOICEABLE.includes(po.status)) throw new FinanceError('NOT_INVOICEABLE', 'That order cannot be invoiced yet. It must have been sent to the vendor and not be fully invoiced or closed.');
    return await this.portal.start({ vendorId: po.vendorId, userId: staffId, portalRole: 'owner', staffId }, ctx.companyId, { poId: input.poId, vendorInvoiceNo: input.vendorInvoiceNo });
  }
}
