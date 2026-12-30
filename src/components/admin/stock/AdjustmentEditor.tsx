'use client';

import { LiveRegion } from '@/components/feedback/LiveRegion';
import { Tell } from '@/components/feedback/Tell';
import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { InlineConfirm } from '@/components/ui/InlineConfirm';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { SegmentedChoice } from '@/components/ui/SegmentedChoice';
import { useDebouncedValue } from '@/components/ui/useDebouncedValue';
import { attempt, buttonClass, cardClass, Chip, fieldClass, Message, money, primaryClass, type Notice } from '@/components/ui/screen-kit';
import { MODE_WORDS, type AdjustMode } from '@/lib/stock-adjustments';
import type { Choice } from '@/lib/payment-options';
import {
  adjustmentItemAction,
  adjustmentItemByCodeAction,
  adjustmentPasteAction,
  previewStockAdjustmentAction,
  saveStockAdjustmentAction,
  submitStockAdjustmentAction,
  type AdjustmentDetail,
  type AdjustmentFormView,
  type AdjustmentItemView,
} from '@/server/domains/stock/adjustment-actions';
import type { AdjustLineResult, AdjustPreview } from '@/server/domains/stock/adjustments';

interface EditLine {
  key: string;
  item: AdjustmentItemView;
  mode: AdjustMode;
  quantity: string;
  unit: Choice | null;
  reason: Choice | null;
  note: string;
  cost: string;
  bin: Choice | null;
  lot: string;
  expires: string;
}

let counter = 0;
const nextKey = (): string => {
  counter += 1;
  return `l${String(counter)}`;
};

const MODES = [
  { value: 'in', label: MODE_WORDS.in },
  { value: 'out', label: MODE_WORDS.out },
  { value: 'set', label: MODE_WORDS.set },
] as const satisfies readonly { value: AdjustMode; label: string }[];

/** The unit of an item as a choice, or none for the base unit or a unit the item is not kept in. */
const unitChoice = (item: AdjustmentItemView, unitId: string | null): Choice | null => {
  const found = unitId === null ? undefined : item.units.find((u) => u.id === unitId);
  return found === undefined ? null : { id: found.id, label: found.name };
};

const fresh = (item: AdjustmentItemView, over: Partial<EditLine> = {}): EditLine => ({
  key: nextKey(),
  item,
  mode: 'out',
  quantity: '',
  unit: unitChoice(item, item.scannedUnitId),
  reason: null,
  note: '',
  cost: '',
  bin: null,
  lot: '',
  expires: '',
  ...over,
});

/** A reason code as a choice, or none when it is empty or not one of the company's reasons. */
const reasonChoice = (form: AdjustmentFormView, code: string): Choice | null => {
  const found = code === '' ? undefined : form.reasons.find((x) => x.code === code);
  return found === undefined ? null : { id: found.code, label: found.name };
};

const toInput = (l: EditLine, fallbackReason: string) => ({
  productId: l.item.id,
  mode: l.mode,
  quantity: l.quantity === '' ? 0 : Number(l.quantity),
  unitId: l.unit?.id ?? '',
  reasonCode: l.reason?.id ?? fallbackReason,
  note: l.note,
  unitCost: l.cost === '' ? null : Number(l.cost),
  binId: l.bin?.id ?? '',
  lotCode: l.lot,
  lotExpiresOn: l.expires,
});

/**
 * The adjustment form: where the stock is, then one line for each item, more or less or set to what is really there, in any unit the
 * item has, with a reason. What each line will do is worked out on the server as it is typed, so the figures and the reasons a second
 * person would be asked are seen before the document is handed in.
 */
export function AdjustmentEditor({ form, initial, startWith = null }: { form: AdjustmentFormView; initial: AdjustmentDetail | null; startWith?: string | null }) {
  const router = useRouter();
  const [place, setPlace] = useState<Choice | null>(initial?.location === null || initial === null ? form.defaultLocation : { id: initial.location.id, label: `${initial.location.code} · ${initial.location.name}` });
  const [reason, setReason] = useState<Choice | null>(() => {
    const code = initial?.reasonCode ?? '';
    const found = form.reasons.find((r) => r.code === code);
    return found === undefined ? null : { id: found.code, label: found.name };
  });
  const [note, setNote] = useState(initial?.note ?? '');
  const [lines, setLines] = useState<EditLine[]>([]);
  const [loadingLines, setLoadingLines] = useState(initial !== null && initial.lines.length > 0);
  const [version, setVersion] = useState<number | null>(initial?.version ?? null);
  const [docId, setDocId] = useState<string | null>(initial?.id ?? null);
  const [preview, setPreview] = useState<AdjustPreview | null>(null);
  /** The request the figures on screen answer. They are current only while it is what was last typed. */
  const [answered, setAnswered] = useState('');
  const [notice, setNotice] = useState<Notice>(null);
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState('');
  const [pasting, setPasting] = useState(false);
  const [pasted, setPasted] = useState('');
  const [addKey, setAddKey] = useState(0);
  const codeRef = useRef<HTMLInputElement>(null);

  // A draft being opened again: each line's item is read once, so its units and batch rule are known.
  useEffect(() => {
    if (initial === null || initial.lines.length === 0) return;
    let live = true;
    void Promise.all(
      initial.lines.map(async (l) => {
        const r = await adjustmentItemAction(l.productId);
        return { l, item: r.ok ? r.data : null };
      }),
    ).then((rows) => {
      if (!live) return;
      setLines(
        rows.flatMap(({ l, item }) =>
          item === null
            ? []
            : [
                fresh(item, {
                  mode: l.mode,
                  quantity: String(l.entered),
                  unit: unitChoice(item, l.unitId),
                  reason: l.reasonCode === '' ? null : { id: l.reasonCode, label: l.reasonName === '' ? l.reasonCode : l.reasonName },
                  note: l.note,
                  cost: l.costGiven === null ? '' : String(l.costGiven),
                  bin: l.binId === null ? null : { id: l.binId, label: l.binCode ?? 'Bin' },
                  lot: l.lotCode ?? '',
                  expires: l.lotExpiresOn ?? '',
                }),
              ],
        ),
      );
      setLoadingLines(false);
    });
    return () => {
      live = false;
    };
  }, [initial]);

  // Opened from an item's own row: that item is already on the first line.
  useEffect(() => {
    if (startWith === null || initial !== null) return;
    let live = true;
    void adjustmentItemAction(startWith).then((r) => {
      if (live && r.ok && r.data !== null) {
        const item = r.data;
        setLines((all) => (all.some((l) => l.item.id === item.id) ? all : [...all, fresh(item)]));
      }
    });
    return () => {
      live = false;
    };
  }, [startWith, initial]);

  const payload = useMemo(
    () => ({ id: docId ?? '', version, locationId: place?.id ?? '', reasonCode: reason?.id ?? '', note, lines: lines.map((l) => toInput(l, reason?.id ?? '')) }),
    [docId, version, place, reason, note, lines],
  );
  const asked = lines.length > 0 && (place !== null || !form.byLocation) ? JSON.stringify(payload) : '';
  const wanted = useDebouncedValue(asked, 350);
  useEffect(() => {
    if (wanted === '') return;
    let live = true;
    void previewStockAdjustmentAction(JSON.parse(wanted) as unknown).then((r) => {
      if (!live) return;
      if (r.ok) {
        setPreview(r.data);
        setAnswered(wanted);
      } else setNotice({ kind: 'error', text: r.error });
    });
    return () => {
      live = false;
    };
  }, [wanted]);

  const shown = lines.length === 0 ? null : preview;
  const current = asked !== '' && answered === asked;
  const resultOf = (index: number): AdjustLineResult | undefined => (shown?.lines.length === lines.length ? shown.lines[index] : undefined);

  const addItem = (item: AdjustmentItemView, over: Partial<EditLine> = {}) => {
    setLines((all) => {
      const same = all.find((l) => l.item.id === item.id && l.bin === null && l.lot === '');
      if (same !== undefined && over.mode === undefined) return all;
      return [...all, fresh(item, over)];
    });
    setNotice(null);
  };

  const pickItem = async (c: Choice | null) => {
    setAddKey((k) => k + 1);
    if (c === null) return;
    const r = await adjustmentItemAction(c.id);
    if (!r.ok || r.data === null) {
      setNotice({ kind: 'error', text: r.ok ? 'That item cannot be adjusted.' : r.error });
      return;
    }
    addItem(r.data);
  };

  const scan = async () => {
    const typed = code.trim();
    if (typed === '') return;
    const r = await adjustmentItemByCodeAction(typed);
    if (!r.ok) {
      setNotice({ kind: 'error', text: r.error });
      return;
    }
    if (r.data === null) {
      setNotice({ kind: 'error', text: `Nothing has the code ${typed}.` });
      return;
    }
    const item = r.data;
    setLines((all) => {
      const same = all.find((l) => l.item.id === item.id && (l.unit?.id ?? null) === item.scannedUnitId && l.mode === 'in');
      return same === undefined ? [...all, fresh(item, { mode: 'in', quantity: '1' })] : all.map((l) => (l.key === same.key ? { ...l, quantity: String(Number(l.quantity === '' ? '0' : l.quantity) + 1) } : l));
    });
    setCode('');
    setNotice(null);
    codeRef.current?.focus();
  };

  const paste = async () => {
    const r = await adjustmentPasteAction(pasted);
    if (!r.ok) {
      setNotice({ kind: 'error', text: r.error });
      return;
    }
    const items = await Promise.all(r.data.lines.map(async (l) => ({ l, item: await adjustmentItemAction(l.productId) })));
    setLines((all) => [
      ...all,
      ...items.flatMap(({ l, item }) =>
        item.ok && item.data !== null
          ? [fresh(item.data, { mode: l.mode as AdjustMode, quantity: String(l.quantity), unit: unitChoice(item.data, l.unitId), reason: reasonChoice(form, l.reasonCode) })]
          : [],
      ),
    ]);
    setNotice(r.data.problems.length === 0 ? null : { kind: 'error', text: r.data.problems.join(' ') });
    if (r.data.problems.length === 0) {
      setPasted('');
      setPasting(false);
    }
  };

  const change = (key: string, over: Partial<EditLine>) => setLines((all) => all.map((l) => (l.key === key ? { ...l, ...over } : l)));

  const save = async (): Promise<string | null> => {
    const res = await attempt(saveStockAdjustmentAction(payload));
    if (!res.ok) {
      setNotice({ kind: 'error', text: res.error });
      return null;
    }
    setDocId(res.data.id);
    setVersion(res.data.version);
    return res.data.id;
  };

  const saveDraft = async () => {
    setBusy(true);
    setNotice(null);
    const id = await save();
    setBusy(false);
    if (id !== null) {
      if (initial === null) router.replace(`/admin/inventory/adjustments/${id}`);
      else setNotice({ kind: 'ok', text: 'Saved.' });
    }
  };

  const handIn = async () => {
    setBusy(true);
    setNotice(null);
    const id = await save();
    if (id === null) {
      setBusy(false);
      return;
    }
    const res = await attempt(submitStockAdjustmentAction(id));
    setBusy(false);
    if (!res.ok) {
      setNotice({ kind: 'error', text: res.error });
      return;
    }
    router.replace(`/admin/inventory/adjustments/${id}`);
    router.refresh();
  };

  /** Leaving asks first when something has been typed that is not saved. */
  const leave =
    lines.length === 0 && note === '' ? (
      <Link href="/admin/inventory/adjustments" className={buttonClass}>
        Back to adjustments
      </Link>
    ) : (
      <InlineConfirm label="Leave this adjustment" action="Leave without saving" confirm="Yes, leave" busy={busy} onConfirm={() => router.push('/admin/inventory/adjustments')} />
    );
  const handInWords = shown?.verdict.needed === true ? 'Hand in for approval' : 'Hand in';
  const problems = shown === null || !current ? 0 : shown.lines.filter((l) => l.problems.length > 0).length;
  const ready = lines.length > 0 && current && problems === 0 && lines.every((l) => l.quantity !== '' && (l.mode === 'set' || Number(l.quantity) > 0)) && (place !== null || !form.byLocation);

  return (
    <div className="w-full space-y-5">
      <div className="flex justify-end">{leave}</div>
      <div className={`${cardClass} space-y-3`}>
        <Message notice={notice} />
        <div className="grid gap-3 sm:grid-cols-2">
          {form.byLocation ? <ChoicePicker label="Where the stock is" source="stock-locations" choice={place} onChoice={setPlace} placeholder="Choose a location" required /> : null}
          <ChoicePicker label="Reason for the lines that have none" source="stock-adjust-reasons" choice={reason} onChoice={setReason} placeholder="Choose a reason" clearable />
        </div>
        <label className="block text-sm font-medium text-fg">
          Note
          <input type="text" className={`${fieldClass} mt-1`} value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} placeholder="Anything the next person should know" />
        </label>
      </div>

      <div className={`${cardClass} space-y-3`}>
        <h3 className="text-sm font-semibold text-fg-strong">Add items</h3>
        <div className="grid gap-3 sm:grid-cols-2">
          <ChoicePicker key={addKey} label="Search an item" source="stock-products" choice={null} onChoice={(c) => void pickItem(c)} placeholder="Name, SKU or stock code" />
          <label className="block text-sm font-medium text-fg">
            Scan or type a code
            <input
              ref={codeRef}
              type="text"
              className={`${fieldClass} mt-1`}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void scan();
                }
              }}
              placeholder="Press Enter to add it"
              autoComplete="off"
            />
          </label>
        </div>
        <button type="button" className="text-sm font-semibold text-indigo-700 hover:underline dark:text-indigo-300" onClick={() => setPasting((p) => !p)} aria-expanded={pasting}>
          {pasting ? 'Hide pasted rows' : 'Paste rows from a sheet'}
        </button>
        {pasting ? (
          <div className="space-y-2">
            <label className="block text-sm font-medium text-fg">
              One row for each item: code, quantity, reason code
              <textarea className={`${fieldClass} mt-1 min-h-28 font-mono`} value={pasted} onChange={(e) => setPasted(e.target.value)} placeholder={'SKU-001, 5, FOUND\nSKU-002, -3, DAMAGED\nSKU-003, =12.5, RECOUNT'} />
            </label>
            <p className="text-xs text-fg-muted">A minus before the quantity takes stock out; an equals sign sets it to what is really there.</p>
            <button type="button" className={buttonClass} onClick={() => void paste()} disabled={pasted.trim() === ''}>
              Add these rows
            </button>
          </div>
        ) : null}
      </div>

      {loadingLines ? <p className="text-sm text-fg-muted" aria-busy="true">Loading the lines…</p> : null}
      <ul className="space-y-3" aria-label="Lines of the adjustment">
        {lines.map((l, index) => (
          <LineCard key={l.key} line={l} index={index} form={form} binMode={shown?.binMode ?? 'off'} place={place} result={resultOf(index)} current={current} onChange={(over) => change(l.key, over)} onRemove={() => setLines((all) => all.filter((x) => x.key !== l.key))} documentReason={reason} />
        ))}
      </ul>
      {lines.length === 0 && !loadingLines ? <p className="rounded-xl border border-dashed border-line p-6 text-center text-sm text-fg-muted">No items yet. Search for one, scan a code or paste rows above.</p> : null}

      {shown === null ? null : (
        <div className={`${cardClass} space-y-2`} aria-live="polite">
          <p className="flex flex-wrap gap-x-6 gap-y-1 text-sm text-fg">
            <span>Stock added: <span className="font-mono font-semibold">{money(String(shown.verdict.gainValue))}</span></span>
            <span>Stock lost: <span className="font-mono font-semibold">{money(String(shown.verdict.lossValue))}</span></span>
          </p>
          {shown.verdict.needed ? (
            <LiveRegion as="div" className="text-sm text-fg" kind="status">
              <p className="font-semibold">A second person will be asked to agree:</p>
              <ul className="list-disc pl-5 text-fg-muted">
                {shown.verdict.why.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            </LiveRegion>
          ) : null}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className={primaryClass} onClick={() => void handIn()} disabled={busy || !ready} data-testid="adjust-hand-in">
          {busy ? 'Working…' : handInWords}
        </button>
        <button type="button" className={buttonClass} onClick={() => void saveDraft()} disabled={busy || lines.length === 0 || (form.byLocation && place === null)}>
          Save as a draft
        </button>
        {leave}
        {problems > 0 ? <LiveRegion as="span" className="text-sm text-red-700" kind="status">{problems === 1 ? 'One line needs a change.' : `${String(problems)} lines need a change.`}</LiveRegion> : null}
      </div>
    </div>
  );
}

function LineCard({ line: l, index, form, binMode, place, result, current, onChange, onRemove, documentReason }: { line: EditLine; index: number; form: AdjustmentFormView; binMode: string; place: Choice | null; result: AdjustLineResult | undefined; current: boolean; onChange: (over: Partial<EditLine>) => void; onRemove: () => void; documentReason: Choice | null }) {
  const modes = form.policy.allowSetMode ? MODES : MODES.filter((m) => m.value !== 'set');
  const hasUnits = form.policy.otherUnits && l.item.units.length > 0;
  const direction = ({ in: 'gain', out: 'loss', set: null } as const)[l.mode];
  const showCost = (l.mode === 'in' || l.mode === 'set') && form.policy.gainCostRule !== 'item_cost';
  const usesBins = binMode !== 'off';
  const more = usesBins || l.item.tracking !== 'none';
  return (
    <li className="rounded-xl border border-line bg-surface-raised p-3 sm:p-4" data-line={l.item.sku}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-bold break-words text-fg-strong">{l.item.name}</p>
          <p className="text-xs text-fg-muted">
            <span className="font-mono">{l.item.sku}</span> · counted in {l.item.baseUnit.name}
          </p>
        </div>
        <button type="button" className={buttonClass} onClick={onRemove} aria-label={`Remove ${l.item.name}`}>
          Remove
        </button>
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-[auto_minmax(0,9rem)_minmax(0,12rem)] sm:items-end">
        <SegmentedChoice label={`How ${l.item.name} changes`} hideLabel value={l.mode} options={modes} onChange={(mode) => onChange({ mode, reason: null })} />
        <label className="block text-sm font-medium text-fg">
          <span className="sr-only">{`Quantity of ${l.item.name}`}</span>
          <span aria-hidden>{l.mode === 'set' ? 'Really there' : 'Quantity'}</span>
          <input type="number" inputMode="decimal" min={0} step="any" className={`${fieldClass} mt-1`} value={l.quantity} onChange={(e) => onChange({ quantity: e.target.value })} aria-label={`Quantity of ${l.item.name}`} data-testid="adjust-quantity" />
        </label>
        {hasUnits ? (
          <ChoicePicker
            key={l.item.id}
            label="Unit"
            source="stock-adjust-units"
            filters={{ product: l.item.id }}
            choice={l.unit ?? { id: l.item.baseUnit.id, label: l.item.baseUnit.name }}
            onChoice={(c) => onChange({ unit: c === null || c.id === l.item.baseUnit.id ? null : c })}
            placeholder={l.item.baseUnit.name}
          />
        ) : (
          <div className="block text-sm font-medium text-fg">
            Unit
            <output className={`${fieldClass} mt-1 block min-h-[2.5rem] bg-surface-raised text-fg-muted`}>{l.item.baseUnit.name}</output>
          </div>
        )}
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <ChoicePicker
          key={`${l.key}-${l.mode}`}
          label="Reason"
          source="stock-adjust-reasons"
          {...(direction === null ? {} : { filters: { direction } })}
          choice={l.reason ?? documentReason}
          onChoice={(c) => onChange({ reason: c })}
          placeholder="Choose a reason"
        />
        <label className="block text-sm font-medium text-fg">
          Note
          <input type="text" className={`${fieldClass} mt-1`} value={l.note} maxLength={300} onChange={(e) => onChange({ note: e.target.value })} />
        </label>
      </div>
      {showCost ? (
        <label className="mt-3 block max-w-xs text-sm font-medium text-fg">
          Cost of each {l.item.baseUnit.name} added{form.policy.gainCostRule === 'entered_or_item' ? ' (empty uses the item’s cost)' : ''}
          <input type="number" inputMode="decimal" min={0} step="any" className={`${fieldClass} mt-1`} value={l.cost} onChange={(e) => onChange({ cost: e.target.value })} />
        </label>
      ) : null}
      {more ? (
        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          {usesBins && place !== null ? <ChoicePicker key={`${l.key}-bin`} label="Bin" source="stock-adjust-bins" filters={{ location: place.id }} choice={l.bin} onChoice={(c) => onChange({ bin: c })} placeholder="Let the rules choose" clearable /> : null}
          {l.item.tracking === 'none' ? null : (
            <label className="block text-sm font-medium text-fg">
              Batch
              <input type="text" className={`${fieldClass} mt-1`} value={l.lot} onChange={(e) => onChange({ lot: e.target.value })} placeholder="Batch number" />
            </label>
          )}
          {l.item.tracking === 'lot_expiry' && l.mode !== 'out' ? (
            <label className="block text-sm font-medium text-fg">
              Expires on
              <input type="date" className={`${fieldClass} mt-1`} value={l.expires} onChange={(e) => onChange({ expires: e.target.value })} />
            </label>
          ) : null}
        </div>
      ) : null}
      {result === undefined ? null : (
        <div className={`mt-3 border-t border-line pt-3 text-sm ${current ? '' : 'opacity-60'}`} aria-live="polite" aria-busy={!current} data-result>
          <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-fg">
            <span>
              {result.onHand} <span aria-hidden>→</span>
              <span className="sr-only"> becomes </span> <span className="font-semibold">{result.after}</span> {result.baseUnit}
            </span>
            {result.delta === 0 ? null : <Chip tone={result.delta > 0 ? 'green' : 'amber'}>{`${result.delta > 0 ? '+' : ''}${String(result.delta)} ${result.baseUnit}`}</Chip>}
            {result.value === 0 ? null : <span className="font-mono text-fg-muted">{money(String(result.value))}</span>}
          </p>
          {(current ? result.problems : []).map((p) => (
            <Tell kind="error" title={p} key={p} />
          ))}
        </div>
      )}
      <span className="sr-only">{`Line ${String(index + 1)}`}</span>
    </li>
  );
}
