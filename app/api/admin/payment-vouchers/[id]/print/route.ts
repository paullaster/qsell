import { NextResponse } from 'next/server';
import { getContainer } from '@/server/di/container';
import { buildPaymentVoucherDocument, printableLines, paymentVoucherFileName, type VoucherPrintMode } from '@/server/domains/vendors/payment-voucher-document';
import { renderPaymentVoucherPdf } from '@/server/adapters/pdf/pdfkit-payment-voucher.adapter';
import { run } from '@/server/domains/finance/action-runner';
import { FinanceError } from '@/server/domains/finance/errors';
import { businessTimeZone } from '@/server/kernel/numbering/business-date';
import { dateIn, whenIn } from '@/lib/business-time-format';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail = (status: number, error: string) => NextResponse.json({ ok: false, error }, { status, headers: { 'Cache-Control': 'no-store' } });

/**
 * GET a payment voucher as a PDF: `?mode=voucher` (the default) is the signed copy the company files, `?mode=remittance` the advice the
 * vendor receives, which exists only once the voucher is paid. Needs `payment_vouchers:read`; a voucher of another company is not found.
 * `?inline=1` shows it in the browser.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const query = new URL(request.url).searchParams;
  const inline = query.get('inline') === '1';
  const mode: VoucherPrintMode = query.get('mode') === 'remittance' ? 'remittance' : 'voucher';
  const result = await run('payment_vouchers:read', { surface: 'vendor_payments/print', action: mode }, async (ctx) => {
    if (!UUID.test(id)) throw new FinanceError('NOT_FOUND', 'That payment voucher could not be found.');
    const c = getContainer();
    const found = await c.vendorPayments.get(ctx.companyId, id);
    const number = found?.voucher.number ?? null;
    if (found === null || number === null) throw new FinanceError('NOT_FOUND', 'That payment voucher could not be found, or it has no number yet.');
    if (mode === 'remittance' && found.voucher.status !== 'paid') throw new FinanceError('NOT_PAID', 'A remittance advice exists once the voucher is paid.');
    const zone = businessTimeZone();
    const document = buildPaymentVoucherDocument(
      mode,
      { voucher: found.voucher, vendorName: found.vendorName, methodName: found.methodName, createdName: found.createdName, approvedName: found.approvedName, paidName: found.paidName, advance: found.advance === null ? null : { orderNumber: found.advance.orderNumber, reason: found.advance.reason }, lines: printableLines(found) },
      await c.companySettings.getProfile(),
      { day: (iso) => dateIn(iso, zone), at: (iso) => whenIn(iso, zone) },
    );
    return { fileName: paymentVoucherFileName(mode, number), pdf: await renderPaymentVoucherPdf(document) };
  });
  if (!result.ok) {
    let status = result.code === 'NOT_FOUND' ? 404 : 400;
    if (result.forbidden === true) status = 403;
    return fail(status, result.error);
  }
  return new NextResponse(new Uint8Array(result.data.pdf), { status: 200, headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${result.data.fileName}"`, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store' } });
}
