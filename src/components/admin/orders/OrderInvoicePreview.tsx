'use client';

import { ProductEditLink } from '@/components/admin/ProductEditLink';
import { AppImage } from '@/components/ui/AppImage';
import { Modal } from '@/components/ui/Modal';
import { addressLine, money } from '@/lib/order-admin';
import { confirmationRefusal } from '@/lib/invoice-gate';
import { lineDisplay, lineFromRow, quantityParts } from '@/lib/unit-rules';
import { DocumentLines } from '@/components/ui/DocumentLines';
import { shownPaymentReference } from '@/lib/paymentReference';
import type { PublicCompany } from '@/lib/company-view';
import type { Order } from '@/types/index';
import { has } from '@/lib/values';
import { useDate } from '@/components/business-time';

interface Props {
  order: Order;
  canEditProducts?: boolean;
  company: PublicCompany;
  busy: boolean;
  onClose: () => void;
  onEmail: () => void;
  onDownload: (type: 'tax_invoice') => void;
}

/** The tax invoice as it will print, from the company's and the order's own data. */
export function OrderInvoicePreview({ order, canEditProducts = false, company, busy, onClose, onEmail, onDownload }: Props) {
  const date = useDate();
  // A sale that is not confirmed has no tax invoice to look at: the reason is shown instead.
  const refusal = confirmationRefusal(order, order.status === 'cancelled' || order.status === 'failed');
  const companyAddress = [
    company.streetAddress,
    company.city,
    company.countyOrState,
    company.postalCode,
  ]
    .filter((p) => p !== '')
    .join(', ');
  if (refusal !== null) {
    return (
      <Modal title="Tax invoice preview" onClose={onClose}>
        <div className="space-y-4">
          <p className="text-sm text-fg" data-testid="preview-not-yet">{refusal}</p>
          <div className="flex justify-end">
            <button type="button" onClick={onClose} className="min-h-10 cursor-pointer rounded-lg bg-surface-sunken px-4 py-2 text-xs font-bold text-fg-strong">Close</button>
          </div>
        </div>
      </Modal>
    );
  }
  return (
    <Modal title="Tax invoice preview" onClose={onClose}>
      {/* print-sheet pins this subtree to dark-on-white regardless of scheme */}
      <div className="print-sheet w-full space-y-5 rounded-xl bg-white p-4 text-fg-strong sm:p-8">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-line-strong pb-4">
          <div className="flex min-w-0 items-start gap-3">
            {!has(company.logoUrl) ? null : (
              <AppImage
                src={company.logoUrl}
                alt={`${company.tradingName} logo`}
                width={48}
                height={48}
                sizes="48px"
                unoptimized
                className="h-12 w-12 rounded-lg border border-line-strong object-contain"
              />
            )}
            <div className="min-w-0">
              <h3 className="text-lg font-black tracking-tight uppercase">{company.tradingName}</h3>
              {company.tagline === '' ? null : (
                <p className="text-[10px] tracking-wider text-fg-subtle uppercase">
                  {company.tagline}
                </p>
              )}
              <p className="text-xs text-fg-faint">{company.legalName}</p>
              <p className="mt-1 text-[11px] leading-relaxed text-fg-subtle">
                {companyAddress}
                <br />
                {company.country}
                {has(company.locationLabel) ? ` · ${company.locationLabel}` : ''}
                <br />
                {company.email} · {company.phone}
                {has(company.kraPin) ? <><br />KRA PIN: {company.kraPin}</> : null}
              </p>
            </div>
          </div>
          <div className="shrink-0 text-right">
            <span className="block text-sm font-black tracking-wide text-fg-strong">
              TAX INVOICE
            </span>
            <span className="mt-1 block font-mono text-sm font-bold">#{order.orderNumber}</span>
            <span className="text-xs text-fg-subtle">
              {date(order.createdAt)}
            </span>
            <span className="mt-1 block text-[11px] text-fg-subtle capitalize">
              {order.paymentStatus.replace(/_/g, ' ')}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 text-xs sm:grid-cols-2">
          <div>
            <strong className="block text-[10px] text-fg-subtle uppercase">Bill / Ship To</strong>
            <p className="text-sm font-bold">{order.customerName}</p>
            <p>{order.customerPhone}</p>
            {has(order.customerEmail) ? <p>{order.customerEmail}</p> : null}
            <p>{addressLine(order.shippingAddress)}</p>
          </div>
          <div>
            <strong className="block text-[10px] text-fg-subtle uppercase">Payment</strong>
            <p>
              Method:{' '}
              <strong className="uppercase">{order.paymentMethod.replace(/_/g, ' ')}</strong>
            </p>
            <p>
              Reference:{' '}
              <strong className="font-mono">{shownPaymentReference(order) ?? '—'}</strong>
            </p>
            <p>
              Courier: <strong>{order.shippingCourier ?? 'Not assigned'}</strong>
            </p>
            <p>
              Tracking: <strong className="font-mono">{order.trackingNumber ?? 'PENDING'}</strong>
            </p>
          </div>
        </div>

        <DocumentLines
          label="Items"
          money={(n) => money(n, order.currency)}
          lines={order.items.map((item) => ({
            name: item.productName,
            sku: item.sku,
            quantity: quantityParts(lineFromRow(item)).quantity,
            unit: quantityParts(lineFromRow(item)).unit,
            unitPrice: lineDisplay(lineFromRow(item)).unitPrice,
            total: item.totalPrice,
            aside: <ProductEditLink productId={item.productId} name={item.productName} canEdit={canEditProducts} />,
          }))}
        />

        <div className="ml-auto w-full max-w-[220px] space-y-1 text-xs">
          <div className="flex justify-between text-fg-faint">
            <span>Subtotal</span>
            <span className="font-mono">{money(order.subtotal, order.currency)}</span>
          </div>
          <div className="flex justify-between text-fg-faint">
            <span>VAT</span>
            <span className="font-mono">{money(order.tax, order.currency)}</span>
          </div>
          <div className="flex justify-between text-fg-faint">
            <span>Shipping</span>
            <span className="font-mono">{money(order.shippingFee, order.currency)}</span>
          </div>
          <div className="flex justify-between border-t border-line-strong pt-2 text-sm font-black">
            <span>Total</span>
            <span className="font-mono">{money(order.totalAmount, order.currency)}</span>
          </div>
        </div>

        {company.invoiceFooterNote === '' ? null : (
          <p className="border-t border-line-strong pt-3 text-[11px] text-fg-subtle">
            {company.invoiceFooterNote}
          </p>
        )}

        <div className="flex flex-wrap justify-end gap-3 border-t border-line-strong pt-4">
          <button
            type="button"
            onClick={onClose}
            className="min-h-10 cursor-pointer rounded-lg bg-surface-sunken px-4 py-2 text-xs font-bold text-fg-strong"
          >
            Close
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onEmail}
            className="min-h-10 cursor-pointer rounded-lg bg-indigo-600 px-4 py-2 text-xs font-bold text-white disabled:opacity-50"
          >
            Email Tax Invoice
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => onDownload('tax_invoice')}
            className="min-h-10 cursor-pointer rounded-lg bg-surface-raised px-4 py-2 text-xs font-bold text-fg-strong disabled:opacity-50"
          >
            Download Tax Invoice
          </button>
        </div>
      </div>
    </Modal>
  );
}
