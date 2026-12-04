import { getContainer } from '@/server/di/container';
import type { PrintOptions } from '@/lib/print-profiles';
import type { InvoiceDocumentType } from '@/server/domains/invoices/service';
import { issuePrintouts } from './issue';
import type { PrintChannel } from './print-log';

/**
 * What the invoice service asks for once a document has its number: the paper and the mark of each copy, after the printout has
 * been agreed and written down. Pass it only where a person prints, downloads or sends the document; the invoices the system
 * makes by itself do not use it and are not printouts.
 */
export async function invoicePrinting(input: {
  orderId: string;
  type: InvoiceDocumentType;
  channel: PrintChannel;
  userId: string | null;
  customer: boolean;
  copies?: number | null;
}): Promise<(invoiceNumber: string) => Promise<PrintOptions>> {
  const company = await getContainer().companySettings.ensureSeeded();
  const kind = input.type === 'proforma' ? 'proforma' : 'invoice';
  const documentId = input.type === 'delivery_invoice' ? `${input.orderId}:delivery` : input.orderId;
  return async (invoiceNumber) =>
    (
      await issuePrintouts({
        companyId: company.id,
        userId: input.userId ?? 'customer',
        kind,
        documentId,
        documentNumber: invoiceNumber,
        channel: input.channel,
        copies: input.copies ?? null,
        customer: input.customer,
      })
    ).options;
}

/** The same for one part invoice: it has its own number, so it is counted on its own and not with the order's invoice. */
export async function partInvoicePrinting(input: {
  billingId: string;
  channel: PrintChannel;
  userId: string;
}): Promise<(invoiceNumber: string) => Promise<PrintOptions>> {
  const company = await getContainer().companySettings.ensureSeeded();
  return async (invoiceNumber) =>
    (
      await issuePrintouts({
        companyId: company.id,
        userId: input.userId,
        kind: 'invoice',
        documentId: `part:${input.billingId}`,
        documentNumber: invoiceNumber,
        channel: input.channel,
        copies: null,
        customer: false,
      })
    ).options;
}
