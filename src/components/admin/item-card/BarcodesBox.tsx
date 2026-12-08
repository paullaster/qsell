'use client';

import Link from 'next/link';
import { use, useId, useState, type SyntheticEvent } from 'react';
import { BARCODE_KIND_WORDS, type BarcodeRow, type ItemUnit } from '@/lib/barcodes';
import {
  addItemBarcodeAction,
  generateItemBarcodeAction,
  makeItemBarcodeMainAction,
  removeItemBarcodeAction,
} from '@/server/domains/item-card/actions';
import {
  attempt,
  buttonClass,
  Chip,
  fieldClass,
  LoadFailed,
  Message,
  primaryClass,
  type Notice,
} from '@/components/ui/screen-kit';
import { InlineConfirm } from '@/components/ui/InlineConfirm';
import { SegmentedChoice } from '@/components/ui/SegmentedChoice';
import type { Answer } from './boxes';

/**
 * The barcodes of the item: the main one first, each with the unit it stands for. People who may manage them add a code by typing it
 * or scanning it into the box (a scanner types the digits and presses Enter, which adds it), make another the main one, or remove one.
 * The server decides what is a good code and who holds it; nothing is checked here beyond what the server will say again.
 */
export function BarcodesBox({
  productId,
  answer,
  unitsAnswer,
  canManage,
}: {
  productId: string;
  answer: Answer<BarcodeRow[]>;
  unitsAnswer: Answer<ItemUnit[]>;
  canManage: boolean;
}) {
  const first = use(answer);
  const unitsResult = use(unitsAnswer);
  const [rows, setRows] = useState<BarcodeRow[]>(first.ok ? first.data : []);
  const [notice, setNotice] = useState<Notice>(null);
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState('');
  const [unit, setUnit] = useState('');
  const [note, setNote] = useState('');
  const [main, setMain] = useState(false);
  const uid = useId();
  if (!first.ok) return <LoadFailed error={first.error} />;
  const units = unitsResult.ok ? unitsResult.data : [];
  const baseUnit = units.find((u) => u.isBase);

  const run = async (call: ReturnType<typeof addItemBarcodeAction>, done?: () => void) => {
    setBusy(true);
    const res = await attempt(call);
    setBusy(false);
    if (res.ok) {
      setRows(res.data);
      setNotice(null);
      done?.();
    } else {
      setNotice({ kind: 'error', text: res.error });
    }
  };

  const generate = () =>
    void run(
      generateItemBarcodeAction(productId, {
        unitId: unit === '' ? null : unit,
        note,
        makePrimary: main,
      }),
      () => {
        setCode('');
        setNote('');
        setMain(false);
      },
    );

  const add = (event: SyntheticEvent) => {
    event.preventDefault();
    void run(
      addItemBarcodeAction(productId, {
        code,
        unitId: unit === '' ? null : unit,
        note,
        makePrimary: main,
      }),
      () => {
        setCode('');
        setNote('');
        setMain(false);
      },
    );
  };

  return (
    <div className="space-y-3">
      {rows.length === 0 ? (
        <p className="text-sm text-fg-muted">This item has no barcode yet.</p>
      ) : (
        <>
          <ul className="divide-y divide-line" aria-label="Barcodes of this item">
            {rows.map((r) => (
              <li
                key={r.id}
                className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"
                data-barcode={r.code}
              >
                <div className="min-w-0">
                  <span className="font-mono font-semibold break-all text-fg-strong">{r.code}</span>
                  <span className="ml-2 inline-flex flex-wrap gap-1 align-middle">
                    {r.isPrimary ? <Chip tone="green">Main</Chip> : null}
                    <Chip tone="gray">{BARCODE_KIND_WORDS[r.kind]}</Chip>
                    {r.unitCode === null ? null : <Chip tone="sky">{r.unitCode}</Chip>}
                  </span>
                  {r.note === '' ? null : <p className="text-xs text-fg-muted">{r.note}</p>}
                </div>
                {canManage ? (
                  <div className="flex flex-wrap gap-2">
                    {r.isPrimary ? null : (
                      <button
                        type="button"
                        className={buttonClass}
                        disabled={busy}
                        onClick={() => void run(makeItemBarcodeMainAction(r.id))}
                      >
                        Make main
                      </button>
                    )}
                    <InlineConfirm
                      label={`Remove barcode ${r.code}`}
                      action="Remove"
                      confirm="Remove it"
                      busy={busy}
                      onConfirm={() => void run(removeItemBarcodeAction(r.id))}
                    />
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
          <Link href={`/admin/products/${productId}/labels`} className={buttonClass}>
            Print labels
          </Link>
        </>
      )}
      {canManage ? (
        <form
          onSubmit={add}
          className="space-y-3 rounded-lg bg-surface-sunken p-3"
          aria-label="Add a barcode"
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor={`${uid}-code`} className="mb-1 block text-xs font-semibold text-fg">
                Barcode
              </label>
              <input
                id={`${uid}-code`}
                value={code}
                onChange={(e) => setCode(e.target.value)}
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                inputMode="text"
                maxLength={60}
                placeholder="Scan it or type it"
                className={`${fieldClass} font-mono`}
              />
            </div>
            <div>
              <label htmlFor={`${uid}-note`} className="mb-1 block text-xs font-semibold text-fg">
                Note (optional)
              </label>
              <input
                id={`${uid}-note`}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                maxLength={200}
                placeholder="For example: the carton of 12"
                className={fieldClass}
              />
            </div>
          </div>
          {units.length > 1 ? (
            <SegmentedChoice
              label="This code stands for"
              value={unit}
              onChange={setUnit}
              options={units.map((u) => ({
                value: u.isBase ? '' : u.id,
                label: u.isBase
                  ? `One ${u.code}`
                  : `One ${u.code} (${String(u.perBase)} ${baseUnit?.code ?? ''})`,
              }))}
            />
          ) : null}
          <label className="flex min-h-10 items-center gap-2 text-sm text-fg">
            <input type="checkbox" checked={main} onChange={(e) => setMain(e.target.checked)} />
            Make it the main barcode
          </label>
          <div className="flex flex-wrap items-center gap-3">
            <button type="submit" className={primaryClass} disabled={busy || code.trim() === ''}>
              {busy ? 'Saving…' : 'Add barcode'}
            </button>
            <button type="button" className={buttonClass} disabled={busy} onClick={generate}>
              Make a code for me
            </button>
            <Message notice={notice} />
          </div>
        </form>
      ) : (
        <Message notice={notice} />
      )}
    </div>
  );
}
