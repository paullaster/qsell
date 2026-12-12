'use client';

import { use, useId, useState, type SyntheticEvent } from 'react';
import type { ItemVendorRow, ReorderNumbers, ReplenishmentView } from '@/lib/replenishment';
import { figure } from '@/lib/item-card';
import {
  addItemVendorAction,
  makeItemVendorPreferredAction,
  removeItemVendorAction,
  saveItemNumbersAction,
  updateItemVendorAction,
} from '@/server/domains/item-card/actions';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { InlineConfirm } from '@/components/ui/InlineConfirm';
import { attempt, buttonClass, Chip, fieldClass, LoadFailed, Message, primaryClass, type Notice } from '@/components/ui/screen-kit';
import type { Choice } from '@/lib/payment-options';
import type { Answer } from './boxes';

const text = (n: number | null): string => (n === null ? '' : figure(n));

interface NumberFields {
  reorderPoint: string;
  reorderMax: string;
  safetyStock: string;
  leadTimeDays: string;
}
const fieldsOf = (n: ReorderNumbers): NumberFields => ({
  reorderPoint: text(n.reorderPoint),
  reorderMax: text(n.reorderMax),
  safetyStock: text(n.safetyStock),
  leadTimeDays: text(n.leadTimeDays),
});

/** Four boxes for one scope (the item, or one place). Blank means not set; the server decides what is acceptable. */
function NumbersForm({
  title,
  start,
  canManage,
  save,
  hint,
  onRemove,
}: {
  title: string;
  start: ReorderNumbers;
  canManage: boolean;
  /** Returns the refusal in words, or null when it was saved. */
  save: (f: NumberFields) => Promise<string | null>;
  hint?: string;
  onRemove?: () => void;
}) {
  const uid = useId();
  const [f, setF] = useState<NumberFields>(fieldsOf(start));
  const [notice, setNotice] = useState<Notice>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (event: SyntheticEvent) => {
    event.preventDefault();
    setBusy(true);
    const refused = await save(f);
    setBusy(false);
    setNotice(refused === null ? { kind: 'ok', text: 'Saved.' } : { kind: 'error', text: refused });
  };
  const box = (key: keyof NumberFields, label: string, placeholder: string) => (
    <div>
      <label htmlFor={`${uid}-${key}`} className="mb-1 block text-xs font-semibold text-fg">
        {label}
      </label>
      <input
        id={`${uid}-${key}`}
        inputMode="decimal"
        value={f[key]}
        disabled={!canManage}
        onChange={(e) => setF({ ...f, [key]: e.target.value })}
        placeholder={placeholder}
        className={fieldClass}
        autoComplete="off"
      />
    </div>
  );
  return (
    <form onSubmit={(e) => void submit(e)} className="space-y-3 rounded-lg bg-surface-sunken p-3" aria-label={title} data-numbers={title}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-sm font-semibold text-fg-strong">{title}</h4>
        {onRemove === undefined || !canManage ? null : (
          <InlineConfirm label={`Remove the numbers for ${title}`} action="Remove" confirm="Remove them" busy={busy} onConfirm={onRemove} />
        )}
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {box('reorderPoint', 'Reorder point', hint ?? 'Not set')}
        {box('reorderMax', 'Most to hold', 'No limit')}
        {box('safetyStock', 'Safety stock', 'None')}
        {box('leadTimeDays', 'Lead time (days)', 'Not set')}
      </div>
      {canManage ? (
        <div className="flex flex-wrap items-center gap-3">
          <button type="submit" className={primaryClass} disabled={busy}>
            {busy ? 'Saving…' : 'Save'}
          </button>
          <Message notice={notice} />
        </div>
      ) : null}
    </form>
  );
}

interface VendorFields {
  code: string;
  barcode: string;
  cost: string;
  lead: string;
  min: string;
  note: string;
  preferred: boolean;
}
const blankVendor: VendorFields = { code: '', barcode: '', cost: '', lead: '', min: '', note: '', preferred: false };

function VendorForm({ editing, canManage, onDone, productId, setRows }: { editing: ItemVendorRow | null; canManage: boolean; onDone: () => void; productId: string; setRows: (r: ItemVendorRow[]) => void }) {
  const uid = useId();
  const [vendor, setVendor] = useState<Choice | null>(null);
  const [f, setF] = useState<VendorFields>(
    editing === null
      ? blankVendor
      : {
          code: editing.vendorItemCode,
          barcode: editing.vendorBarcode,
          cost: text(editing.lastCost),
          lead: text(editing.leadTimeDays),
          min: text(editing.minOrderQuantity),
          note: editing.note,
          preferred: editing.isPreferred,
        },
  );
  const [notice, setNotice] = useState<Notice>(null);
  const [busy, setBusy] = useState(false);
  if (!canManage) return null;
  const submitWords = editing === null ? 'Add vendor' : 'Save';
  const submit = async (event: SyntheticEvent) => {
    event.preventDefault();
    const body = { vendorItemCode: f.code, vendorBarcode: f.barcode, lastCost: f.cost, leadTimeDays: f.lead, minOrderQuantity: f.min, note: f.note };
    setBusy(true);
    const res = await attempt(editing === null ? addItemVendorAction(productId, { ...body, vendorId: vendor?.id, isPreferred: f.preferred }) : updateItemVendorAction(editing.id, body));
    setBusy(false);
    if (res.ok) {
      setRows(res.data);
      setNotice(null);
      setVendor(null);
      setF(blankVendor);
      onDone();
    } else {
      setNotice({ kind: 'error', text: res.error });
    }
  };
  const field = (key: keyof VendorFields, label: string, extra: { placeholder?: string; mono?: boolean; max?: number } = {}) => (
    <div>
      <label htmlFor={`${uid}-${key}`} className="mb-1 block text-xs font-semibold text-fg">
        {label}
      </label>
      <input
        id={`${uid}-${key}`}
        value={String(f[key])}
        onChange={(e) => setF({ ...f, [key]: e.target.value })}
        placeholder={extra.placeholder ?? ''}
        maxLength={extra.max ?? 60}
        className={`${fieldClass} ${extra.mono === true ? 'font-mono' : ''}`}
        autoComplete="off"
      />
    </div>
  );
  return (
    <form onSubmit={(e) => void submit(e)} className="space-y-3 rounded-lg bg-surface-sunken p-3" aria-label={editing === null ? 'Add a vendor' : 'Change the vendor line'}>
      {editing === null ? (
        <ChoicePicker label="Vendor" source="vendors" createHref="/admin/vendors/new" createdKind="vendor" createLabel="Add a vendor" choice={vendor} onChoice={setVendor} placeholder="Search by name or number" required clearable={false} />
      ) : (
        <p className="text-sm font-semibold text-fg-strong">{editing.vendorName}</p>
      )}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {field('code', "The vendor's code for this item", { mono: true })}
        {field('barcode', "The vendor's barcode", { mono: true, max: 48 })}
        {field('cost', 'Last cost per unit', { placeholder: 'Not known' })}
        {field('lead', 'Lead time (days)', { placeholder: 'Not set' })}
        {field('min', 'Smallest order', { placeholder: 'No minimum' })}
        {field('note', 'Note', { max: 200 })}
      </div>
      {editing === null ? (
        <label className="flex min-h-10 items-center gap-2 text-sm text-fg">
          <input type="checkbox" checked={f.preferred} onChange={(e) => setF({ ...f, preferred: e.target.checked })} />
          Make this the preferred vendor
        </label>
      ) : null}
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" className={primaryClass} disabled={busy || (editing === null && vendor === null)}>
          {busy ? 'Saving…' : submitWords}
        </button>
        {editing === null ? null : (
          <button type="button" className={buttonClass} onClick={onDone}>
            Cancel
          </button>
        )}
        <Message notice={notice} />
      </div>
    </form>
  );
}

/**
 * When the item is reordered and who it is bought from: the numbers for the item, numbers for particular places where they differ,
 * and the vendors with their own codes. The old low-stock figure answers until a reorder point is set.
 */
export function ReplenishmentBox({ productId, answer, canManage }: { productId: string; answer: Answer<ReplenishmentView>; canManage: boolean }) {
  const first = use(answer);
  const [view, setView] = useState<ReplenishmentView | null>(first.ok ? first.data : null);
  const [rows, setRows] = useState<ItemVendorRow[]>(first.ok ? first.data.vendors : []);
  const [place, setPlace] = useState<Choice | null>(null);
  const [editing, setEditing] = useState<ItemVendorRow | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [busy, setBusy] = useState(false);
  if (!first.ok || view === null) return <LoadFailed error={first.ok ? 'Could not load.' : first.error} />;

  const saveNumbers = (locationId: string | null) => async (f: NumberFields): Promise<string | null> => {
    const res = await attempt(saveItemNumbersAction(productId, locationId, { reorderPoint: f.reorderPoint, reorderMax: f.reorderMax, safetyStock: f.safetyStock, leadTimeDays: f.leadTimeDays }));
    if (res.ok) {
      setView(res.data);
      return null;
    }
    return res.error;
  };
  const vendorCall = async (call: ReturnType<typeof removeItemVendorAction>) => {
    setBusy(true);
    const res = await attempt(call);
    setBusy(false);
    if (res.ok) {
      setRows(res.data);
      setNotice(null);
    } else {
      setNotice({ kind: 'error', text: res.error });
    }
  };
  const withoutPlace = (id: string) => async () => {
    const refused = await saveNumbers(id)({ reorderPoint: '', reorderMax: '', safetyStock: '', leadTimeDays: '' });
    if (refused === null) setView((v) => (v === null ? v : { ...v, places: v.places.filter((p) => p.locationId !== id) }));
  };
  const taken = new Set(view.places.map((p) => p.locationId));

  return (
    <div className="space-y-4">
      <NumbersForm
        title="This item"
        start={view.item}
        canManage={canManage}
        save={saveNumbers(null)}
        hint={view.oldLowStock > 0 ? `${figure(view.oldLowStock)} (the old low-stock figure)` : undefined}
      />
      {view.places.map((p) => (
        <NumbersForm key={`${p.locationId}-${JSON.stringify(p.numbers)}`} title={p.name} start={p.numbers} canManage={canManage} save={saveNumbers(p.locationId)} hint="As the item" onRemove={() => void withoutPlace(p.locationId)()} />
      ))}
      {canManage ? (
        <div className="max-w-sm">
          <ChoicePicker
            label="Different numbers for one place"
            source="stock-locations"
            choice={place}
            onChoice={(c) => {
              setPlace(null);
              if (c !== null && !taken.has(c.id)) {
                setView((v) => (v === null ? v : { ...v, places: [...v.places, { locationId: c.id, code: '', name: c.label, numbers: { reorderPoint: null, reorderMax: null, safetyStock: null, leadTimeDays: null } }] }));
              }
            }}
            placeholder="Choose a place"
            clearable
          />
        </div>
      ) : null}
      <div className="space-y-2">
        <h4 className="text-sm font-semibold text-fg-strong">Vendors</h4>
        {rows.length === 0 ? (
          <p className="text-sm text-fg-muted">No vendor is set for this item.</p>
        ) : (
          <ul className="divide-y divide-line" aria-label="Vendors of this item">
            {rows.map((v) => (
              <li key={v.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm" data-item-vendor={v.vendorName}>
                <div className="min-w-0">
                  <span className="font-semibold text-fg-strong">{v.vendorName}</span>
                  <span className="ml-2 inline-flex flex-wrap gap-1 align-middle">{v.isPreferred ? <Chip tone="green">Preferred</Chip> : null}</span>
                  <p className="text-xs text-fg-muted">
                    {[
                      v.vendorItemCode === '' ? null : `Code ${v.vendorItemCode}`,
                      v.lastCost === null ? null : `Last cost ${figure(v.lastCost)}`,
                      v.leadTimeDays === null ? null : `${String(v.leadTimeDays)} days`,
                      v.minOrderQuantity === null ? null : `Smallest order ${figure(v.minOrderQuantity)}`,
                    ]
                      .filter((x): x is string => x !== null)
                      .join(' · ')}
                  </p>
                </div>
                {canManage ? (
                  <div className="flex flex-wrap gap-2">
                    {v.isPreferred ? null : (
                      <button type="button" className={buttonClass} disabled={busy} onClick={() => void vendorCall(makeItemVendorPreferredAction(v.id))}>
                        Make preferred
                      </button>
                    )}
                    <button type="button" className={buttonClass} disabled={busy} onClick={() => setEditing(v)}>
                      Change
                    </button>
                    <InlineConfirm label={`Remove vendor ${v.vendorName}`} action="Remove" confirm="Remove it" busy={busy} onConfirm={() => void vendorCall(removeItemVendorAction(v.id))} />
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        <VendorForm key={editing?.id ?? 'new'} editing={editing} canManage={canManage} onDone={() => setEditing(null)} productId={productId} setRows={setRows} />
      </div>
      <Message notice={notice} />
    </div>
  );
}
