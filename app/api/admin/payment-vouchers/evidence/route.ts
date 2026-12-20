import { getContainer } from '@/server/di/container';
import { evidenceUpload } from '@/server/domains/finance/evidence-upload';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** A photo or scan kept with a payment voucher (the invoice copy, a receipt, a bank slip). Needs `payment_vouchers:create`. */
export const POST = evidenceUpload({
  permission: 'payment_vouchers:create',
  idField: 'voucherId',
  noun: 'a payment voucher',
  surface: 'vendor_payments/documents',
  attach: async (_finance, ctx, id, file) => await getContainer().vendorPayments.attach(ctx, id, file),
  path: (id) => `/admin/vendors/payments/${id}`,
});
