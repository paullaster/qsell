'use client';

import { CheckCircle2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { printOnce } from '@/lib/till/print-once';
import { fitPage, pageRule, receiptBlockMm } from '@/lib/till/receipt-page';
import { createPortal } from 'react-dom';
import { useWhen } from '@/components/business-time';
import { Modal } from '@/components/ui/Modal';
import type { SaleSummary } from '@/server/domains/selling/cash-sales/cash-sale-service';
import { has, orElse } from '@/lib/values';
import type { BrandBlock } from '@/lib/print-branding';
import { useMoney } from '@/components/company-currency';
import { cashReceiptPrintAction } from '@/server/domains/selling/cash-sales/cash-sale-actions';
import type { ReceiptDiscount } from '@/server/domains/selling/cash-sales/till-rules';

/** The name the counter gives a customer who was not asked for: it is not printed as if it were someone's. */
const WALK_IN_NAME = 'Walk-in customer';

/** After the sale: the receipt, the change to give in large figures, print, and the next sale one press away. */
export function SaleDone({ sale, brand, receiptDiscount, printAfterSale = false, onClose }: { sale: SaleSummary; brand: BrandBlock; receiptDiscount: ReceiptDiscount; printAfterSale?: boolean; onClose: () => void }) {
  const kes = useMoney();
  const { job, problem, print } = useReceiptPrinting(sale.orderId);
  const asked = useRef(false);
  useEffect(() => {
    // Once for this sale, even if React mounts this twice.
    if (printAfterSale && !asked.current) {
      asked.current = true;
      void print();
    }
  }, [printAfterSale, print]);
  return (
    <Modal title="Sale complete" onClose={onClose}>
      <section aria-label="Receipt" data-testid="receipt" className="space-y-4">
        <div className="flex items-center gap-3 rounded-2xl bg-emerald-600/10 p-4 text-emerald-700">
          <CheckCircle2 className="size-10 shrink-0" aria-hidden />
          <div>
            <p className="text-sm font-semibold">Change to give</p>
            <p className="font-mono text-4xl font-bold" data-testid="receipt-change">{kes(sale.changeDue)}</p>
          </div>
        </div>
        <div className="space-y-1 text-sm">
          <h2 className="text-base font-bold text-fg-strong">Receipt {orElse(sale.receiptNumber, '(being made)')}</h2>
          <p className="text-fg-muted">Sale {sale.orderNumber} · {sale.customerName}</p>
        </div>
        <dl className="space-y-1 text-sm">
          {receiptDiscount !== 'hidden' && sale.discount > 0 ? <div className="flex justify-between gap-3 text-emerald-700" data-testid="receipt-discount"><dt>You saved</dt><dd className="font-mono">{kes(sale.discount)}</dd></div> : null}
          <div className="flex justify-between gap-3 text-base font-bold text-fg-strong"><dt>Total</dt><dd className="font-mono">{kes(sale.total)}</dd></div>
          {sale.tenders.map((t) => (
            <div key={t.label + t.kind + String(t.applied)} className="flex justify-between gap-3"><dt>{t.label}{t.reference === null ? '' : ` (${t.reference})`}</dt><dd className="font-mono">{kes(t.applied)}</dd></div>
          ))}
        </dl>
        {sale.warning === undefined ? null : <p role="alert" className="text-sm text-amber-700">{sale.warning}</p>}
        <PrintedReceipt sale={sale} brand={brand} receiptDiscount={receiptDiscount} job={job} />
        {problem === null ? null : <p role="alert" className="text-sm text-red-700 print:hidden">{problem}</p>}
        <div className="flex flex-wrap gap-2 print:hidden">
          <button type="button" className="inline-flex min-h-12 cursor-pointer items-center rounded-xl border border-line px-5 text-sm font-semibold text-fg hover:bg-hover" onClick={() => void print()}>Print receipt</button>
          <button type="button" autoFocus className="inline-flex min-h-12 flex-1 cursor-pointer items-center justify-center rounded-xl bg-indigo-600 px-5 text-base font-bold text-white hover:bg-indigo-500" onClick={onClose} data-testid="new-sale">New sale</button>
        </div>
      </section>
    </Modal>
  );
}

/** What the printer is given: only this (the page and the dialog are left out), on till paper of the width chosen in the printing settings, without the browser's own header and footer. */
const receiptCss = (widthMm: number): string => `
.receipt-print { display: none; width: ${String(receiptBlockMm(widthMm))}mm; margin: 0 auto; padding: 4mm 0; color: #000; background: #fff; font: 12px/1.35 ui-monospace, 'Courier New', monospace; break-after: page; }
.receipt-print:last-of-type { break-after: auto; }
.receipt-print h1 { margin: 0; font-size: 16px; text-align: center; }
.receipt-print p { margin: 0; }
.receipt-print .c { text-align: center; }
.receipt-print .small { font-size: 10.5px; }
.receipt-print .mark { border: 1px solid #000; text-align: center; font-weight: 700; padding: 1px 0; margin-bottom: 6px; }
.receipt-print .logo { display: block; margin: 0 auto 2mm; max-width: 40mm; max-height: 18mm; object-fit: contain; filter: grayscale(1) contrast(1.4); }
.receipt-print hr { border: 0; border-top: 1px dashed #000; margin: 6px 0; }
.receipt-print .row { display: flex; justify-content: space-between; gap: 8px; }
.receipt-print .big { font-size: 14px; font-weight: 700; }
@media print {
  body > *:not(.receipt-print) { display: none !important; }
  .receipt-print { display: block; }
}`;

const PAGE_STYLE = 'receipt-page-style';

/** The copies to print: one mark for each, and the paper width. Null means no printing has been asked for, so a single unmarked copy waits hidden. */
export interface ReceiptJob {
  marks: string[];
  widthMm: number;
  heightMm: number | null;
}

/**
 * Asks the server for this sale's printouts (it records them and decides who may print again), then opens the print dialog once the
 * marked copies are on the page. A refusal comes back as words to show.
 */
function useReceiptPrinting(orderId: string): { job: ReceiptJob | null; problem: string | null; print: () => Promise<void> } {
  const [job, setJob] = useState<ReceiptJob | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const print = async () => {
    setProblem(null);
    try {
      const r = await cashReceiptPrintAction(orderId);
      if (r.ok) setJob(r.data);
      else setProblem(r.error);
    } catch {
      setProblem('The receipt could not be prepared. Check the connection and try again.');
    }
  };
  useEffect(() => {
    if (job === null) return;
    const clear = () => setJob(null);
    window.addEventListener('afterprint', clear, { once: true });
    fitPage(PAGE_STYLE, job.widthMm, job.heightMm);
    window.print();
    return () => window.removeEventListener('afterprint', clear);
  }, [job]);
  return { job, problem, print };
}

const askOnce = printOnce();

/** A finished sale's slip straight to the printer, with no window in between (the Receipt button of the sales list). `onDone` gets the words of a refusal, if there was one. */
export function ReceiptPrinter({ sale, brand, receiptDiscount, onDone }: { sale: SaleSummary; brand: BrandBlock; receiptDiscount: ReceiptDiscount; onDone: (problem?: string) => void }) {
  const logo = brand.logoUrl;
  const [job, setJob] = useState<ReceiptJob | null>(null);
  // Whether the screen is on show now. React mounts, unmounts and mounts again in development: the answer to the one request asked on the
  // first mount arrives after the second, so what matters is the state at the time it arrives, not at the time it was asked.
  const shown = useRef(true);
  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
    };
  }, []);
  useEffect(() => {
    // The printer is asked once for this sale, even if React mounts this twice (development, a recompile, a parent re-render).
    askOnce(sale, () => {
      void cashReceiptPrintAction(sale.orderId).then(
        (r) => {
          if (!shown.current) return;
          if (r.ok) setJob(r.data);
          else onDone(r.error);
        },
        () => onDone('The receipt could not be prepared. Check the connection and try again.'),
      );
    });
  }, [sale, onDone]);
  useEffect(() => {
    if (job === null) return;
    const done = () => onDone();
    window.addEventListener('afterprint', done, { once: true });
    // A logo that is still on its way would print as a blank gap, so the printer is asked once it has arrived (or failed to).
    const ask = () => {
      fitPage(PAGE_STYLE, job.widthMm, job.heightMm);
      window.print();
    };
    if (logo === null) ask();
    else {
      const picture = new window.Image();
      picture.onload = ask;
      picture.onerror = ask;
      picture.src = logo;
    }
    return () => window.removeEventListener('afterprint', done);
  }, [job, logo, onDone]);
  return <PrintedReceipt sale={sale} brand={brand} receiptDiscount={receiptDiscount} job={job} />;
}

function PrintedReceipt({ sale, brand, receiptDiscount, job = null }: { sale: SaleSummary; brand: BrandBlock; receiptDiscount: ReceiptDiscount; job?: ReceiptJob | null }) {
  const kes = useMoney();
  const when = useWhen();
  if (typeof document === 'undefined') return null;
  const marks = job === null ? [''] : job.marks;
  return createPortal(
    <>
      <style>{receiptCss(job?.widthMm ?? 80)}</style>
      <style id={PAGE_STYLE}>{pageRule(job?.widthMm ?? 80, job?.heightMm ?? null, null)}</style>
      {marks.map((mark) => (
    <div className="receipt-print" data-testid="receipt-print" aria-hidden key={mark}>
      {mark === '' ? null : <p className="mark">{mark}</p>}
      {brand.logoUrl === null ? null : (
        // eslint-disable-next-line @next/next/no-img-element -- printed from a hidden block, where a lazy-loaded image would never load
        <img src={brand.logoUrl} alt="" className="logo" loading="eager" />
      )}
      <h1>{brand.name}</h1>
      {[brand.legalName, brand.tagline, brand.address, ...brand.contacts, brand.kraPin].map((line) =>
        line === null ? null : (
          <p key={line} className="c small">{line}</p>
        ),
      )}
      <p className="c">Receipt {orElse(sale.receiptNumber, sale.orderNumber)}</p>
      <p className="c">{when(sale.at)}</p>
      <hr />
      {sale.lines.map((l, i) => (
        // eslint-disable-next-line react/no-array-index-key -- lines can repeat a product at different prices; the order is fixed
        <div key={i}>
          <p>{l.name}</p>
          <div className="row"><span>{[String(l.sold.quantity), l.sold.unit, kes(l.sold.unitPrice)].filter((part) => part !== '').join(' ')}</span><span>{kes(l.total)}</span></div>
          {receiptDiscount === 'per_item' && l.discount > 0 ? <div className="row" data-testid="receipt-line-discount"><span>  Discount</span><span>-{kes(l.discount)}</span></div> : null}
        </div>
      ))}
      <hr />
      {receiptDiscount === 'total' && sale.discount > 0 ? <div className="row" data-testid="receipt-total-discount"><span>Discount</span><span>-{kes(sale.discount)}</span></div> : null}
      <div className="row big"><span>TOTAL</span><span>{kes(sale.total)}</span></div>
      {sale.tenders.map((t) => (
        <div key={t.label + t.kind + String(t.applied)} className="row"><span>{t.label}{t.reference === null ? '' : ` ${t.reference}`}</span><span>{kes(t.handedOver ?? t.applied)}</span></div>
      ))}
      {sale.changeDue > 0 ? <div className="row big"><span>CHANGE</span><span>{kes(sale.changeDue)}</span></div> : null}
      <hr />
      {has(sale.customerName) && sale.customerName !== WALK_IN_NAME ? <p className="c">Customer: {sale.customerName}</p> : null}
      <p className="c">Thank you</p>
    </div>
      ))}
    </>,
    document.body,
  );
}
