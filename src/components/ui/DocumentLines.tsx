import type { CSSProperties, ReactNode } from 'react';

/** One line of a sales document as the person reads it. Whatever is not known is left out, never written as a dash. */
export interface DocumentLine {
  name: string;
  sku?: string | null;
  /** The quantity alone: "2", "60", "2.5". Its unit of measure goes in `unit`, which has a column of its own. */
  quantity: string;
  /** The unit of measure the item was bought or sold in: "PCS", "M", "crate". Left blank when none is recorded. */
  unit?: string | null;
  /** Left out for a document that carries no money (a delivery note, a count): the Unit price and Amount columns are then not drawn. */
  unitPrice?: number;
  total?: number;
  /** The figures for the document's own extra columns, in the order of `extraColumns` (Expected, Received, Counted ...). */
  extras?: string[];
  /** The price before a discount, shown struck through beside the price charged. */
  listUnitPrice?: number | null;
  /** What this line saved the customer. */
  discount?: number;
  /** The tax rate, as a percentage. */
  taxRate?: number | null;
  gift?: boolean;
  /** A short line under the name: a package's choices, a discount's name. */
  note?: string | null;
  /** Something that belongs beside the name, such as the shortcut to edit the product. */
  aside?: ReactNode;
  /** A picture of the item, drawn before the name. */
  thumb?: ReactNode;
  testId?: string;
}

const head = 'text-[11px] font-semibold tracking-[0.08em] text-fg-subtle uppercase';

/**
 * The lines of a quote, proforma, order, invoice or receipt, drawn once so every sales document reads the same. One name and its
 * quiet details on the left, the quantity, the price and the amount in aligned columns on the right; on a phone each line is the name
 * and its amount, with "2 PCS × KES 226.80" beneath. A column that no line needs (discount, tax) is not drawn at all.
 */
export function DocumentLines({ lines, money, label, moreLines = 0, numbered = true, extraColumns = [] }: { lines: readonly DocumentLine[]; money: (n: number) => string; label: string; moreLines?: number; numbered?: boolean; /** Names of columns a document needs between Unit and Unit price. */ extraColumns?: readonly string[] }) {
  const hasPrice = lines.some((l) => l.unitPrice !== undefined);
  const hasTotal = lines.some((l) => l.total !== undefined);
  const hasDiscount = lines.some((l) => (l.discount ?? 0) > 0);
  const hasTax = lines.some((l) => l.taxRate !== null && l.taxRate !== undefined);
  const columns = [numbered ? '1.75rem' : '', 'minmax(0,1fr)', '4.5rem', '4.5rem', ...extraColumns.map(() => '5.5rem'), hasPrice ? '8.5rem' : '', hasDiscount ? '7.5rem' : '', hasTax ? '4.5rem' : '', hasTotal ? '9rem' : ''].filter((c) => c !== '').join(' ');
  const grid = { '--document-columns': columns } as CSSProperties;
  const row = 'md:order-none md:[grid-template-columns:var(--document-columns)]';
  return (
    <div role="table" aria-label={label} className="overflow-hidden rounded-2xl border border-line bg-surface shadow-sm" style={grid}>
      <div role="row" className={`hidden items-center gap-x-4 border-b border-line bg-surface-sunken/60 px-5 py-3 md:grid ${row}`}>
        {numbered ? <span role="columnheader" className={head}>
          <span className="sr-only">Line</span>
        </span> : null}
        <span role="columnheader" className={head}>Item</span>
        <span role="columnheader" className={`${head} text-right`}>Quantity</span>
        <span role="columnheader" className={head}>Unit</span>
        {extraColumns.map((name) => <span key={name} role="columnheader" className={`${head} text-right`}>{name}</span>)}
        {hasPrice ? <span role="columnheader" className={`${head} text-right`}>Unit price</span> : null}
        {hasDiscount ? <span role="columnheader" className={`${head} text-right`}>Discount</span> : null}
        {hasTax ? <span role="columnheader" className={`${head} text-right`}>Tax</span> : null}
        {hasTotal ? <span role="columnheader" className={`${head} text-right`}>Amount</span> : null}
      </div>
      <div role="rowgroup" className="divide-y divide-line/70">
        {lines.map((l, i) => (
          // eslint-disable-next-line react/no-array-index-key -- a product can appear twice at different prices; the order is fixed
          <div key={i} role="row" data-testid={l.testId} className={`flex flex-wrap items-baseline gap-x-3 gap-y-1 px-4 py-4 transition-colors hover:bg-hover/40 md:grid md:items-center md:gap-x-4 md:px-5 ${row}`}>
            {numbered ? <span role="cell" className="hidden text-xs tabular-nums text-fg-faint md:block">{String(i + 1).padStart(2, '0')}</span> : null}
            <div role="cell" className="order-1 min-w-0 flex-1 basis-[55%] md:order-none md:basis-auto">
              <div className="flex items-start gap-3">
                {l.thumb}
                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-2">
                    <p className="min-w-0 text-sm font-semibold leading-snug break-words text-fg-strong">{l.name}</p>
                    {l.aside}
                  </div>
              <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-fg-muted">
                {l.sku === null || l.sku === undefined || l.sku === '' ? null : <span className="font-mono tracking-tight">{l.sku}</span>}
                {l.gift === true ? <span className="rounded-full bg-emerald-500/10 px-2 py-0.5 font-medium text-emerald-700">Free gift</span> : null}
                {l.note === null || l.note === undefined || l.note === '' ? null : <span className="break-words">{l.note}</span>}
              </p>
                </div>
              </div>
            </div>
            <span aria-hidden className="order-3 basis-full md:hidden" />
            <span role="cell" className="order-4 text-xs tabular-nums text-fg-muted md:order-none md:text-right md:text-sm md:text-fg">
              {l.quantity}
            </span>
            <span role="cell" className="order-4 text-xs text-fg-muted md:order-none md:text-sm md:text-fg">{l.unit ?? ''}</span>
            {extraColumns.map((name, k) => <span key={name} role="cell" className="order-4 text-xs tabular-nums text-fg-muted md:order-none md:text-right md:text-sm md:text-fg"><span className="md:hidden">{name.toLowerCase()} </span>{l.extras?.[k] ?? ''}</span>)}
            {hasPrice ? (
              <span role="cell" className="order-5 text-xs tabular-nums text-fg-muted before:mr-1 before:content-['×'] md:order-none md:text-right md:text-sm md:text-fg md:before:content-none">
                {l.listUnitPrice === null || l.listUnitPrice === undefined ? null : <span className="mr-1.5 text-fg-faint line-through md:mr-0 md:block md:text-xs">{money(l.listUnitPrice)}</span>}
                {l.unitPrice === undefined ? '' : money(l.unitPrice)}
              </span>
            ) : null}
            {hasDiscount ? (
              <span role="cell" className={`order-6 text-xs tabular-nums md:order-none md:text-right md:text-sm ${(l.discount ?? 0) > 0 ? 'text-emerald-700' : 'text-fg-muted'}`}>
                {(l.discount ?? 0) > 0 ? <><span className="md:hidden">saves </span>−{money(l.discount ?? 0)}</> : null}
              </span>
            ) : null}
            {hasTax ? (
              <span role="cell" className="order-7 text-xs tabular-nums text-fg-muted md:order-none md:text-right md:text-sm md:text-fg">
                {l.taxRate === null || l.taxRate === undefined ? null : <><span className="md:hidden">tax </span>{String(l.taxRate)}%</>}
              </span>
            ) : null}
            {hasTotal ? <span role="cell" className="order-2 ml-auto text-sm font-semibold tabular-nums text-fg-strong md:order-none md:ml-0 md:text-right">{l.total === undefined ? '' : money(l.total)}</span> : null}
          </div>
        ))}
      </div>
      {moreLines > 0 ? <p className="border-t border-line bg-surface-sunken/40 px-5 py-3 text-xs text-fg-muted">and {moreLines} more {moreLines === 1 ? 'line' : 'lines'}</p> : null}
    </div>
  );
}
