'use client';

import Link from 'next/link';
import { use, useId, useState } from 'react';
import { barRuns, modulesFor, QUIET_MODULES } from '@/lib/barcode-bars';
import { BARCODE_KIND_WORDS, type BarcodeRow } from '@/lib/barcodes';
import type { ItemHeader } from '@/lib/item-card';
import { buttonClass, fieldClass, LoadFailed, PageHeader, primaryClass } from '@/components/ui/screen-kit';
import { SegmentedChoice } from '@/components/ui/SegmentedChoice';
import type { Answer } from './boxes';

/** How big a label is, in millimetres. Small fits a roll of 50 × 30 mm labels; medium fits an A4 sheet of 24 (3 across, 8 down). */
const SIZES = {
  small: { w: 50, h: 30, words: '50 × 30 mm roll' },
  medium: { w: 70, h: 37, words: '70 × 37 mm sheet of 24' },
} as const;
type SizeKey = keyof typeof SIZES;

const MAX_COPIES = 200;

/** The bars of a trade code as a drawing, or nothing for a code that is printed as text. */
function Bars({ code, kind }: { code: string; kind: string }) {
  const modules = modulesFor(code, kind);
  if (modules === null) return null;
  const width = modules.length + QUIET_MODULES * 2;
  return (
    <svg viewBox={`0 0 ${String(width)} 30`} preserveAspectRatio="none" role="img" aria-label={`Barcode ${code}`} className="h-full w-full" shapeRendering="crispEdges">
      {barRuns(modules).map((r) => (
        <rect key={r.x} x={r.x + QUIET_MODULES} y={0} width={r.w} height={30} fill="#000" />
      ))}
    </svg>
  );
}

export function LabelsClient({ productId, header, codes }: { productId: string; header: Answer<ItemHeader>; codes: Answer<BarcodeRow[]> }) {
  const head = use(header);
  const rows = use(codes);
  const uid = useId();
  const [chosen, setChosen] = useState<string | null>(null);
  const [size, setSize] = useState<SizeKey>('small');
  const [copies, setCopies] = useState('24');
  if (!head.ok) return <LoadFailed error={head.error} />;
  if (!rows.ok) return <LoadFailed error={rows.error} />;

  const list = rows.data;
  const code = list.find((r) => r.id === chosen) ?? list[0];
  const n = Math.min(MAX_COPIES, Math.max(1, Math.floor(Number(copies)) || 1));
  const box = SIZES[size];

  return (
    <div className="max-w-6xl space-y-5">
      <PageHeader title={`Labels for ${head.data.name}`} actions={<Link href={`/admin/products/${productId}/card`} className={buttonClass}>Back to the item</Link>} />
      {code === undefined ? (
        <p className="rounded-xl border border-dashed border-line p-6 text-center text-sm text-fg-muted">
          This item has no barcode yet. Add one, or make one, on its card.
        </p>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_8rem] print:hidden">
            <fieldset className="min-w-0 space-y-1">
              <legend className="mb-1 text-sm font-medium text-fg">Which barcode</legend>
              {list.map((r) => (
                <label key={r.id} className="flex min-h-10 items-center gap-2 text-sm text-fg">
                  <input type="radio" name={`${uid}-code`} checked={r.id === code.id} onChange={() => setChosen(r.id)} />
                  <span className="font-mono break-all">{r.code}</span>
                  <span className="text-xs text-fg-muted">
                    {BARCODE_KIND_WORDS[r.kind]}
                    {r.unitCode === null ? '' : `, ${r.unitCode}`}
                  </span>
                </label>
              ))}
            </fieldset>
            <SegmentedChoice
              label="Label size"
              value={size}
              onChange={setSize}
              options={(Object.keys(SIZES) as SizeKey[]).map((k) => ({ value: k, label: SIZES[k].words }))}
            />
            <div>
              <label htmlFor={`${uid}-n`} className="mb-1 block text-sm font-medium text-fg">
                How many
              </label>
              <input id={`${uid}-n`} inputMode="numeric" value={copies} onChange={(e) => setCopies(e.target.value)} className={fieldClass} />
              <p className="mt-1 text-xs text-fg-muted">Up to {String(MAX_COPIES)}.</p>
            </div>
          </div>
          <div>
            <button type="button" className={primaryClass} onClick={() => window.print()} data-print>
              Print {String(n)} {n === 1 ? 'label' : 'labels'}
            </button>
          </div>
          {modulesFor(code.code, code.kind) === null ? (
            <p className="text-xs text-fg-muted print:hidden">This kind of code is printed as text. Only EAN-13, EAN-8 and UPC-A are printed as bars.</p>
          ) : null}
          <style>{`@media print { body * { visibility: hidden; } [data-label-sheet], [data-label-sheet] * { visibility: visible; } [data-label-sheet] { position: absolute; left: 0; top: 0; } @page { margin: 6mm; } }`}</style>
          <div data-label-sheet className="flex flex-wrap gap-[2mm] bg-white p-2 text-black print:p-0" aria-label="Labels to print">
            {Array.from({ length: n }, (_, i) => (
              <div key={i} data-label className="flex shrink-0 flex-col justify-between overflow-hidden border border-dashed border-gray-300 p-[1.5mm] print:border-0" style={{ width: `${String(box.w)}mm`, height: `${String(box.h)}mm` }}>
                <p className="line-clamp-2 text-[2.6mm] leading-tight font-semibold">{head.data.name}</p>
                <div style={{ height: `${String(box.h * 0.45)}mm` }}>
                  <Bars code={code.code} kind={code.kind} />
                </div>
                <p className="text-center font-mono text-[2.6mm] leading-none tracking-wider">{code.code}</p>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
