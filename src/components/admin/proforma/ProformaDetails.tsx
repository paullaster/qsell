'use client';

import { Ban, FilePlus2, Mail, Receipt, ShoppingCart } from 'lucide-react';
import { InlineConfirm } from '@/components/ui/InlineConfirm';
import { Modal } from '@/components/ui/Modal';
import { Chip, buttonClass } from '@/components/ui/screen-kit';
import { lineDisplay, lineFromRow, quantityParts } from '@/lib/unit-rules';
import { DocumentLines } from '@/components/ui/DocumentLines';
import { hasText, money } from '@/lib/quote-display';
import { PROFORMA_STATE_WORDS } from '@/lib/proforma';
import { useDate, useWhen } from '@/components/business-time';
import type { SalesQuote } from '@/server/domains/quotes/service';
import type { ProformaView } from '@/server/domains/quotes/proforma-service';

/**
 * One proforma invoice: who it is for, what it asks them to pay, where it stands, and what can be done with it. Only an open one can be
 * downloaded, emailed or converted; once an order exists it is shown for the record, with the order and the tax invoice that followed.
 */
export function ProformaDetails({
  row,
  quote,
  canUpdate,
  canConvert,
  canDelete,
  canCreate,
  busy,
  error,
  onClose,
  onDownload,
  onEmail,
  onConvert,
  onRevise,
  onWithdraw,
}: {
  row: ProformaView;
  quote: SalesQuote | null;
  canUpdate: boolean;
  canConvert: boolean;
  canDelete: boolean;
  canCreate: boolean;
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onDownload: () => void;
  onEmail: () => void;
  onConvert: () => void;
  onRevise: () => void;
  onWithdraw: () => void;
}) {
  const date = useDate();
  const when = useWhen();
  const words = PROFORMA_STATE_WORDS[row.state];
  const open = row.state === 'open';
  return (
    <Modal title={`${row.proformaNumber} · ${words.label}`} onClose={onClose} extraWide>
      <div className="space-y-5" data-testid="proforma-details">
        {error === null ? null : <p role="alert" className="rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</p>}
        <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {row.customerName === '' && (quote?.customerEmail ?? '') === '' ? null : <Tile label="Customer" value={row.customerName} detail={quote?.customerEmail ?? undefined} />}
          <Tile label="Amount to pay" value={money(row.total, row.currency)} detail={row.validUntil === null ? undefined : `Stands until ${date(row.validUntil)}`} />
          <Tile label="Given out" value={when(row.createdAt)} detail={row.emailedAt === null ? 'Not emailed yet' : `Emailed ${when(row.emailedAt)}`} />
          <div className="rounded-xl border border-line bg-surface p-4">
            <div className="text-xs text-fg-muted">Where it stands</div>
            <div className="mt-1"><Chip tone={words.tone}>{words.label}</Chip></div>
            {row.orderNumber === null ? null : (
              <p className="mt-2 text-xs text-fg-subtle" data-testid="proforma-details-settlement">
                Became order {row.orderNumber}
                {row.settledBy === null ? '.' : `, settled by tax invoice ${row.settledBy}.`}
              </p>
            )}
            {row.independent ? null : <p className="mt-2 text-xs text-fg-subtle">Made from quotation {row.quoteNumber}.</p>}
          </div>
        </section>
        {quote === null ? (
          <p role="status" className="text-sm text-fg-muted">Loading the lines…</p>
        ) : (
          <div className="space-y-3">
            <DocumentLines
              label="What it asks the customer to pay for"
              money={(n) => money(n, row.currency)}
              lines={quote.lines.map((line) => ({ name: line.description, sku: line.sku, quantity: quantityParts(lineFromRow(line)).quantity, unit: quantityParts(lineFromRow(line)).unit, unitPrice: lineDisplay(lineFromRow(line)).unitPrice, total: Number(line.lineAmount), gift: line.isGift }))}
            />
            <dl className="ml-auto w-full max-w-sm space-y-1.5 rounded-2xl border border-line bg-surface p-4 text-sm">
              <div className="flex justify-between"><dt className="text-fg-muted">Before tax</dt><dd className="font-mono tabular-nums">{money(Number(quote.subtotal), row.currency)}</dd></div>
              {Number(quote.shippingFee) > 0 ? <div className="flex justify-between"><dt className="text-fg-muted">Delivery</dt><dd className="font-mono tabular-nums">{money(Number(quote.shippingFee), row.currency)}</dd></div> : null}
              <div className="flex justify-between"><dt className="text-fg-muted">Tax</dt><dd className="font-mono tabular-nums">{money(Number(quote.taxAmount), row.currency)}</dd></div>
              <div className="flex justify-between border-t border-line pt-2 text-base font-semibold text-fg-strong"><dt>Amount to pay</dt><dd className="font-mono tabular-nums">{money(row.total, row.currency)}</dd></div>
            </dl>
            {hasText(quote.publicNotes) ? <p className="text-sm text-fg-muted">{quote.publicNotes}</p> : null}
          </div>
        )}
        <footer className="flex flex-wrap justify-end gap-2 border-t border-line pt-4">
          {open ? (
            <>
              <button type="button" className={buttonClass} disabled={busy} onClick={onDownload}><Receipt className="mr-2 inline h-4 w-4" aria-hidden />Proforma invoice PDF</button>
              {canUpdate ? <button type="button" className={buttonClass} disabled={busy} onClick={onEmail}><Mail className="mr-2 inline h-4 w-4" aria-hidden />Email proforma invoice</button> : null}
              {canConvert ? <button type="button" className={buttonClass} disabled={busy} onClick={onConvert}><ShoppingCart className="mr-2 inline h-4 w-4" aria-hidden />Convert…</button> : null}
            </>
          ) : null}
          {row.independent && canCreate && (open || row.state === 'lapsed') ? <button type="button" className={buttonClass} disabled={busy} onClick={onRevise}><FilePlus2 className="mr-2 inline h-4 w-4" aria-hidden />Create revision</button> : null}
          {row.independent && canDelete && open ? <InlineConfirm label={`Withdraw proforma invoice ${row.proformaNumber}`} action="Withdraw" confirm="Yes, withdraw it" busy={busy} onConfirm={onWithdraw} icon={<Ban className="h-4 w-4" aria-hidden />} /> : null}
          <button type="button" className={buttonClass} onClick={onClose}>Close</button>
        </footer>
      </div>
    </Modal>
  );
}

function Tile({ label, value, detail }: { label: string; value: string; detail?: string }) {
  return (
    <div className="rounded-xl border border-line bg-surface p-4">
      <div className="text-xs text-fg-muted">{label}</div>
      <div className="mt-1 font-semibold break-words text-fg-strong">{value}</div>
      {detail === undefined ? null : <div className="mt-1 text-xs text-fg-subtle">{detail}</div>}
    </div>
  );
}
