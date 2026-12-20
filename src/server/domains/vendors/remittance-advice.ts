import { eq } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { vendorPaymentVouchers } from '@/server/db/drizzle/schema';
import type { CompanyProfile, EmailAttachment } from '@/server/ports/communications';
import { businessTimeZone } from '@/server/kernel/numbering/business-date';
import { dateIn, whenIn } from '@/lib/business-time-format';
import { renderPaymentVoucherPdf } from '@/server/adapters/pdf/pdfkit-payment-voucher.adapter';
import { buildPaymentVoucherDocument, printableLines, paymentVoucherFileName } from './payment-voucher-document';
import type { VendorPaymentService } from './payment-service';

/** The remittance advice of a paid voucher as a mail attachment, or null when the voucher has no number or is not paid. */
export function remittanceAdviceMaker(deps: { db: DrizzleDb; payments: Pick<VendorPaymentService, 'get'>; profile: () => Promise<CompanyProfile> }) {
  return async (voucherId: string): Promise<EmailAttachment | null> => {
    const [row] = await deps.db.select({ companyId: vendorPaymentVouchers.companyId }).from(vendorPaymentVouchers).where(eq(vendorPaymentVouchers.id, voucherId));
    if (row === undefined) return null;
    const found = await deps.payments.get(row.companyId, voucherId);
    const number = found?.voucher.number ?? null;
    if (found === null || number === null || found.voucher.status !== 'paid') return null;
    const zone = businessTimeZone();
    const document = buildPaymentVoucherDocument(
      'remittance',
      { voucher: found.voucher, vendorName: found.vendorName, methodName: found.methodName, createdName: found.createdName, approvedName: found.approvedName, paidName: found.paidName, advance: found.advance === null ? null : { orderNumber: found.advance.orderNumber, reason: found.advance.reason }, lines: printableLines(found) },
      await deps.profile(),
      { day: (iso) => dateIn(iso, zone), at: (iso) => whenIn(iso, zone) },
    );
    return { filename: paymentVoucherFileName('remittance', number), content: await renderPaymentVoucherPdf(document), contentType: 'application/pdf' };
  };
}
