'use client';

import { useEffect, useState } from 'react';
import { binLabelsAction } from '@/server/domains/stock/bin-actions';
import { attempt, buttonClass, primaryClass } from '@/components/ui/screen-kit';
import { qrSvg } from '@/lib/qr';
import { printElement } from '@/lib/print/print-element';

type Size = 'large' | 'small' | 'slip';
interface Label {
  id: string;
  fullCode: string;
  labelCode: string;
}

/** Columns, rows and the size of one label on A4, inside the margins the print frame leaves. */
const SHEETS: Record<
  Size,
  { cols: number; rows: number; w: number; h: number; code: number; qr: number; words: string }
> = {
  large: { cols: 2, rows: 6, w: 90, h: 44, code: 22, qr: 34, words: '12 on a sheet' },
  small: { cols: 3, rows: 8, w: 60, h: 33, code: 15, qr: 25, words: '24 on a sheet' },
  // A receipt or label printer: one label under another on a roll 80 mm wide.
  slip: { cols: 1, rows: 500, w: 74, h: 34, code: 20, qr: 28, words: 'one under another, for a thermal printer' },
};

const SHEET_ID = 'bin-label-sheet';
const SIZE_WORDS: Record<Size, string> = { large: 'Large', small: 'Small', slip: 'Roll' };

/** What a label scans to. It names the label, not the code, so a label stays right when a bin is renamed. */
export const labelPayload = (labelCode: string): string => `qsell:bin:${labelCode}`;

function LabelFace({ label, location, size }: { label: Label; location: string; size: Size }) {
  const spec = SHEETS[size];
  const { path, size: modules } = qrSvg(labelPayload(label.labelCode), 1);
  return (
    <div
      style={{
        width: `${String(spec.w)}mm`,
        height: `${String(spec.h)}mm`,
        boxSizing: 'border-box',
        border: '0.3mm solid #444',
        borderRadius: '2mm',
        padding: '2mm',
        display: 'flex',
        alignItems: 'center',
        gap: '2mm',
        overflow: 'hidden',
        color: '#000',
        background: '#fff',
      }}
    >
      <svg
        role="img"
        aria-label={`Code for ${label.fullCode}`}
        width={`${String(spec.qr)}mm`}
        height={`${String(spec.qr)}mm`}
        viewBox={`0 0 ${String(modules)} ${String(modules)}`}
        style={{ flex: 'none' }}
        shapeRendering="crispEdges"
      >
        <rect width={modules} height={modules} fill="#fff" />
        <path d={path} fill="#000" />
      </svg>
      <div style={{ minWidth: 0 }}>
        <div
          style={{
            fontSize: `${String(spec.code)}pt`,
            fontWeight: 800,
            lineHeight: 1.05,
            wordBreak: 'break-all',
          }}
        >
          {label.fullCode}
        </div>
        <div style={{ fontSize: '8pt', marginTop: '1.5mm', color: '#333' }}>{location}</div>
        <div style={{ fontSize: '8pt', fontFamily: 'monospace', color: '#333' }}>
          {label.labelCode}
        </div>
      </div>
    </div>
  );
}

/** Labels for the bins of a location (or of one container), laid out on A4 and printed from the browser on ordinary paper. */
export function BinLabels({
  locationId,
  locationCode,
  underId,
  onClose,
}: {
  locationId: string;
  locationCode: string;
  underId: string | null;
  onClose: () => void;
}) {
  const [size, setSize] = useState<Size>('large');
  const [state, setState] = useState<{
    labels: Label[];
    more: boolean;
    scope: string | null;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [printing, setPrinting] = useState(false);

  useEffect(() => {
    let current = true;
    void attempt(binLabelsAction(locationId, { underId })).then((res) => {
      if (!current) return;
      if (res.ok && 'data' in res) setState(res.data);
      else setError('error' in res ? res.error : 'Could not load the labels.');
    });
    return () => {
      current = false;
    };
  }, [locationId, underId]);

  const spec = SHEETS[size];
  const perSheet = spec.cols * spec.rows;
  const pages: Label[][] = [];
  for (let i = 0; i < (state?.labels.length ?? 0); i += perSheet)
    pages.push((state?.labels ?? []).slice(i, i + perSheet));

  const print = async () => {
    setPrinting(true);
    await printElement(SHEET_ID, { title: `Bin labels ${locationCode}`, paper: size === 'slip' ? 'slip' : 'a4' });
    setPrinting(false);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-semibold text-fg">Label size</span>
        {(['large', 'small', 'slip'] as const).map((s) => (
          <button
            key={s}
            type="button"
            aria-pressed={size === s}
            className={size === s ? primaryClass : buttonClass}
            onClick={() => setSize(s)}
          >
            {SIZE_WORDS[s]}, {SHEETS[s].words}
          </button>
        ))}
      </div>
      {error === null ? null : (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      )}
      {state === null && error === null ? (
        <p role="status" className="text-sm text-fg-muted">
          Loading…
        </p>
      ) : null}
      {state !== null && state.labels.length === 0 ? (
        <p className="text-sm text-fg-muted">There are no bins to label here yet.</p>
      ) : null}
      {state !== null && state.labels.length > 0 ? (
        <>
          <p className="text-sm text-fg">
            {state.labels.length} label{state.labels.length === 1 ? '' : 's'}{size === 'slip' ? '' : ` on ${String(pages.length)} sheet${pages.length === 1 ? '' : 's'}`}
            {state.scope === null ? '' : `, from ${state.scope}`}.
            {state.more
              ? ' There are more bins than this; open a container to print the rest in parts.'
              : ''}
          </p>
          <div className="max-w-full overflow-x-auto rounded-xl border border-line bg-surface-sunken p-3">
            <div id={SHEET_ID} style={{ background: '#fff' }}>
              {pages.map((page, n) => (
                <div
                  key={page[0]?.id ?? n}
                  style={{
                    display: 'grid',
                    gridTemplateColumns: `repeat(${String(spec.cols)}, ${String(spec.w)}mm)`,
                    gridAutoRows: `${String(spec.h)}mm`,
                    gap: '2mm',
                    justifyContent: 'center',
                    alignContent: 'start',
                    breakAfter: n === pages.length - 1 ? 'auto' : 'page',
                    paddingBottom: '4mm',
                  }}
                >
                  {page.map((label) => (
                    <LabelFace key={label.id} label={label} location={locationCode} size={size} />
                  ))}
                </div>
              ))}
            </div>
          </div>
        </>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={primaryClass}
          disabled={printing || state === null || state.labels.length === 0}
          onClick={() => void print()}
        >
          {printing ? 'Opening print…' : 'Print labels'}
        </button>
        <button type="button" className={buttonClass} onClick={onClose}>
          Close
        </button>
      </div>
    </div>
  );
}
