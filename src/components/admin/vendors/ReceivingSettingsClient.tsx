'use client';

import { use, useState } from 'react';
import Link from 'next/link';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { SegmentedChoice } from '@/components/ui/SegmentedChoice';
import { InlineConfirm } from '@/components/ui/InlineConfirm';
import type { Choice } from '@/lib/payment-options';
import { DISPOSITION_WORDS, type RefusedDisposition } from '@/lib/rgn';
import { attempt, buttonClass, cardClass, Chip, fieldClass, LoadFailed, Message, PageHeader, primaryClass, type Notice } from '@/components/ui/screen-kit';
import { deleteReceivingRuleAction, saveReceivingReasonAction, saveReceivingRuleAction, saveReceivingSettingsAction, setReceivingReasonActiveAction, type receivingSettingsAction } from '@/server/domains/vendors/rgn-actions';

type Loaded = Awaited<ReturnType<typeof receivingSettingsAction>>;
type Settings = Extract<Loaded, { ok: true }>['data'];

export function ReceivingSettingsClient({ firstPromise }: { firstPromise: ReturnType<typeof receivingSettingsAction> }) {
  const res: Loaded = use(firstPromise);
  return res.ok ? <Body initial={res.data} /> : <LoadFailed error={res.error} />;
}

function Switch({ label, hint, checked, onChange }: { label: string; hint: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex min-h-10 items-start gap-3 text-sm text-fg">
      <input type="checkbox" className="mt-1" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>
        <span className="font-medium">{label}</span>
        <span className="block text-xs text-fg-muted">{hint}</span>
      </span>
    </label>
  );
}

const ACTIONS = [
  { value: 'refuse', label: 'Refuse the extra' },
  { value: 'approval', label: 'A second person may accept it' },
] as const;

function Body({ initial }: { initial: Settings }) {
  return (
    <div className="w-full space-y-5">
      <PageHeader title="Receiving goods" intro="How a delivery from a vendor is counted in, where it is put, and when a second person has to agree." />
      <Rules initial={initial} />
      <Reasons initial={initial.reasons} />
      <VendorRules initial={initial.rules} />
    </div>
  );
}

function Rules({ initial }: { initial: Settings }) {
  const [place, setPlace] = useState<Choice | null>(initial.place);
  const [quarantine, setQuarantine] = useState<Choice | null>(initial.quarantine);
  const [bonded, setBonded] = useState<Choice | null>(initial.bonded);
  const [container, setContainer] = useState<Choice | null>(initial.container);
  const [tell, setTell] = useState(initial.notifyVendor);
  const [photo, setPhoto] = useState(initial.photoForRefusals);
  const [warmest, setWarmest] = useState(initial.temperatureLimitC === null ? '' : String(initial.temperatureLimitC));
  const [blind, setBlind] = useState(initial.blindReceiving);
  const [units, setUnits] = useState(initial.otherUnits);
  const [days, setDays] = useState(String(initial.minShelfLifeDays));
  const [action, setAction] = useState<(typeof ACTIONS)[number]['value']>(initial.overDeliveryAction);
  const [value, setValue] = useState(String(initial.approvalValue));
  const [differ, setDiffer] = useState(initial.approverMustDiffer);
  const [noOrder, setNoOrder] = useState(initial.allowNoOrder);
  const [noOrderMax, setNoOrderMax] = useState(String(initial.noOrderMaxValue));
  const draft = () => ({ locationId: place?.id ?? '', quarantineLocationId: quarantine?.id ?? '', bondedLocationId: bonded?.id ?? '', containerCategoryId: container?.id ?? '', notifyVendor: tell, photoForRefusals: photo, temperatureLimitC: warmest.trim() === '' ? null : Number(warmest), blindReceiving: blind, otherUnits: units, minShelfLifeDays: Number(days), overDeliveryAction: action, approvalValue: Number(value), approverMustDiffer: differ, allowNoOrder: noOrder, noOrderMaxValue: Number(noOrderMax) });
  const [saved, setSaved] = useState(JSON.stringify(draft()));
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const changed = JSON.stringify(draft()) !== saved;
  const save = async () => {
    setBusy(true);
    setNotice(null);
    const res = await attempt(saveReceivingSettingsAction(draft()));
    setBusy(false);
    if (!res.ok) setNotice({ kind: 'error', text: res.error });
    else {
      setSaved(JSON.stringify(draft()));
      setNotice({ kind: 'ok', text: 'Saved. It applies to the next delivery received.' });
    }
  };
  return (
    <section className={`${cardClass} space-y-4`} aria-label="Receiving settings">
      <Message notice={notice} />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <ChoicePicker label="Goods go into" source="receiving-locations" choice={place} onChoice={setPlace} placeholder="The default location" clearable />
          <p className="mt-1 text-xs text-fg-muted">Used when a delivery does not name a place. Only takes effect once stock is kept by location.</p>
        </div>
        <div>
          <ChoicePicker label="Goods held for inspection go into" source="receiving-locations" choice={quarantine} onChoice={setQuarantine} placeholder="Holding is not offered" clearable />
          <p className="mt-1 text-xs text-fg-muted">Choose a place that does not sell. A receiver can then hold part of a delivery there.</p>
        </div>
      </div>
      <div>
        <ChoicePicker label="Goods under duty suspension go into" source="receiving-locations" choice={bonded} onChoice={setBonded} placeholder="In-bond receiving is not offered" clearable />
        <p className="mt-1 text-xs text-fg-muted">A bonded place that does not sell. A receiver can mark a line as in bond; it stays there, unsold, until it is moved out once the duty is paid.</p>
      </div>
      <div>
        <ChoicePicker label="Returnable containers are the items in" source="receiving-categories" choice={container} onChoice={setContainer} placeholder="No category" clearable />
        <p className="mt-1 text-xs text-fg-muted">Crates, kegs and bottles with a deposit. They are received as ordinary items, and what each vendor still holds of them is listed under Stamps and containers.</p>
      </div>
      <Switch label="Count without seeing the order" hint="The receiver is not shown what was ordered or what is still to come, only what arrived. The checks against the order still happen when the note is posted." checked={blind} onChange={setBlind} />
      <Switch label="A photograph or paper is needed to refuse goods" hint="Goods cannot be refused on a note until a photograph or a paper that shows why is attached to it." checked={photo} onChange={setPhoto} />
      <label className="block max-w-xs text-sm text-fg">
        <span className="font-medium">Warmest a delivery may arrive (°C)</span>
        <input type="number" inputMode="decimal" step="0.5" className={`${fieldClass} mt-1`} value={warmest} onChange={(e) => setWarmest(e.target.value)} />
        <span className="block text-xs text-fg-muted">For chilled or frozen goods. Warmer than this needs a second person, and the form asks for the temperature and seal number. Leave empty for no limit.</span>
      </label>
      <Switch label="Tell the vendor when a delivery differed" hint="An email to the vendor when part of a delivery was refused, came short or came over the order. The vendor sees the same on its order page either way." checked={tell} onChange={setTell} />
      <Switch label="Count in a case, pack or other unit" hint="A delivery may be counted in any unit the item is kept in. It goes into stock in the item’s own unit." checked={units} onChange={setUnits} />
      <div className="space-y-3 border-t border-line pt-4">
        <h2 className="text-sm font-bold text-fg-strong">When a second person has to agree</h2>
        <SegmentedChoice label="More arrives than the order and its tolerance allow" value={action} options={ACTIONS} onChange={setAction} />
        <p className="text-xs text-fg-muted">How much extra is allowed is set for the whole company under <Link href="/admin/vendors/settings" className="font-semibold underline">Vendor Management settings</Link>, and can differ for one vendor or category in the rules below.</p>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="block text-sm text-fg">
            <span className="font-medium">Fewest days of life left</span>
            <input type="number" inputMode="numeric" min={0} step={1} className={`${fieldClass} mt-1`} value={days} onChange={(e) => setDays(e.target.value)} />
            <span className="block text-xs text-fg-muted">Goods with less life than this need a second person. 0 means no minimum.</span>
          </label>
          <label className="block text-sm text-fg">
            <span className="font-medium">A note worth more than</span>
            <input type="number" inputMode="decimal" min={0} step="any" className={`${fieldClass} mt-1`} value={value} onChange={(e) => setValue(e.target.value)} />
            <span className="block text-xs text-fg-muted">Needs a second person. 0 means no limit.</span>
          </label>
        </div>
        <Switch label="The second person must be someone else" hint="Off lets a person who may agree to notes post their own." checked={differ} onChange={setDiffer} />
      </div>
      <div className="space-y-3 border-t border-line pt-4">
        <h2 className="text-sm font-bold text-fg-strong">Goods that arrive with no order</h2>
        <Switch label="Allow receiving goods with no order" hint="For vendors who deliver without being ordered from. People who may do it list what arrived, and an order marked as made at the dock is made for it. Off by default." checked={noOrder} onChange={setNoOrder} />
        {noOrder ? (
          <label className="block max-w-xs text-sm text-fg">
            <span className="font-medium">Most a delivery may be worth</span>
            <input type="number" inputMode="decimal" min={0} step="any" className={`${fieldClass} mt-1`} value={noOrderMax} onChange={(e) => setNoOrderMax(e.target.value)} />
            <span className="block text-xs text-fg-muted">0 means no limit.</span>
          </label>
        ) : null}
      </div>
      <div>
        <button type="button" className={primaryClass} disabled={busy || !changed} onClick={() => void save()}>Save</button>
      </div>
    </section>
  );
}

interface Reason { code: string; name: string; disposition: RefusedDisposition; isActive: boolean }

function Reasons({ initial }: { initial: Reason[] }) {
  const [list, setList] = useState(initial);
  const [editing, setEditing] = useState<{ code: string; name: string; disposition: RefusedDisposition; isNew: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const take = async (call: Promise<{ ok: true; data: Reason[] } | { ok: false; error: string }>) => {
    setBusy(true);
    setNotice(null);
    const res = await attempt(call);
    setBusy(false);
    if (!res.ok) setNotice({ kind: 'error', text: res.error });
    else {
      setList(res.data);
      setEditing(null);
    }
  };
  return (
    <section className={`${cardClass} space-y-3`} aria-label="Reasons for refusing goods">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-bold text-fg-strong">Reasons for refusing goods</h2>
        <button type="button" className={buttonClass} onClick={() => setEditing({ code: '', name: '', disposition: 'return', isNew: true })}>Add a reason</button>
      </div>
      <Message notice={notice} />
      <ul className="divide-y divide-line">
        {list.map((r) => (
          <li key={r.code} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
            <span className={r.isActive ? 'text-fg' : 'text-fg-muted'}>
              <span className="font-medium">{r.name}</span> · {DISPOSITION_WORDS[r.disposition].label}
              {r.isActive ? null : <Chip tone="gray">Stopped</Chip>}
            </span>
            <span className="flex gap-2">
              <button type="button" className={buttonClass} onClick={() => setEditing({ code: r.code, name: r.name, disposition: r.disposition, isNew: false })}>Change</button>
              <button type="button" className={buttonClass} disabled={busy} onClick={() => void take(setReceivingReasonActiveAction(r.code, !r.isActive))}>{r.isActive ? 'Stop' : 'Bring back'}</button>
            </span>
          </li>
        ))}
      </ul>
      {editing === null ? null : (
        <form className="space-y-3 rounded-lg border border-line p-3" aria-label={editing.isNew ? 'New reason' : 'Change the reason'} onSubmit={(e) => { e.preventDefault(); void take(saveReceivingReasonAction({ code: editing.code, name: editing.name, disposition: editing.disposition })); }}>
          <label className="block text-sm text-fg">
            <span className="font-medium">Code</span>
            <input className={`${fieldClass} mt-1 font-mono`} value={editing.code} disabled={!editing.isNew} maxLength={30} onChange={(e) => setEditing({ ...editing, code: e.target.value.toLowerCase() })} placeholder="broken_in_transit" required />
          </label>
          <label className="block text-sm text-fg">
            <span className="font-medium">Name</span>
            <input className={`${fieldClass} mt-1`} value={editing.name} maxLength={60} onChange={(e) => setEditing({ ...editing, name: e.target.value })} required />
          </label>
          <SegmentedChoice label="What happens to goods refused for this reason" value={editing.disposition} options={(Object.keys(DISPOSITION_WORDS) as RefusedDisposition[]).map((value) => ({ value, label: DISPOSITION_WORDS[value].label }))} onChange={(disposition) => setEditing({ ...editing, disposition })} />
          <div className="flex gap-2">
            <button type="submit" className={primaryClass} disabled={busy}>Save the reason</button>
            <button type="button" className={buttonClass} onClick={() => setEditing(null)}>Back</button>
          </div>
        </form>
      )}
    </section>
  );
}

type Rule = Settings['rules'][number];

function VendorRules({ initial }: { initial: Rule[] }) {
  const [list, setList] = useState(initial);
  const [adding, setAdding] = useState(false);
  const [vendor, setVendor] = useState<Choice | null>(null);
  const [category, setCategory] = useState<Choice | null>(null);
  const [over, setOver] = useState('');
  const [days, setDays] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const take = async (call: Promise<{ ok: true; data: Rule[] } | { ok: false; error: string }>, done: () => void) => {
    setBusy(true);
    setNotice(null);
    const res = await attempt(call);
    setBusy(false);
    if (!res.ok) setNotice({ kind: 'error', text: res.error });
    else {
      setList(res.data);
      done();
    }
  };
  const close = () => { setAdding(false); setVendor(null); setCategory(null); setOver(''); setDays(''); };
  return (
    <section className={`${cardClass} space-y-3`} aria-label="Rules for a vendor or a category">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-bold text-fg-strong">Different rules for a vendor or a category</h2>
        <button type="button" className={buttonClass} onClick={() => setAdding(true)}>Add a rule</button>
      </div>
      <p className="text-xs text-fg-muted">The extra allowed over the order and the fewest days of life left can differ for one vendor, one item category, or the two together. A figure left blank is the company’s own.</p>
      <Message notice={notice} />
      {list.length === 0 ? null : (
        <ul className="divide-y divide-line">
          {list.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm text-fg">
              <span>
                <span className="font-medium">{[r.vendorName, r.categoryName].filter((x): x is string => x !== null).join(' · ')}</span>
                {r.overPercent === null ? '' : ` · ${String(r.overPercent)}% extra allowed`}
                {r.minShelfLifeDays === null ? '' : ` · at least ${String(r.minShelfLifeDays)} days of life left`}
              </span>
              <InlineConfirm label={`Remove the rule for ${[r.vendorName, r.categoryName].filter((x): x is string => x !== null).join(' ')}`} action="Remove" confirm="Yes, remove it" busy={busy} onConfirm={() => void take(deleteReceivingRuleAction(r.id), () => undefined)} />
            </li>
          ))}
        </ul>
      )}
      {!adding ? null : (
        <form className="space-y-3 rounded-lg border border-line p-3" aria-label="New rule" onSubmit={(e) => { e.preventDefault(); void take(saveReceivingRuleAction({ vendorId: vendor?.id ?? '', categoryId: category?.id ?? '', overPercent: over, minShelfLifeDays: days }), close); }}>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <ChoicePicker label="Vendor" source="vendors" choice={vendor} onChoice={setVendor} placeholder="Any vendor" clearable />
            <ChoicePicker label="Item category" source="receiving-categories" choice={category} onChoice={setCategory} placeholder="Any category" clearable />
            <label className="block text-sm text-fg">
              <span className="font-medium">Extra allowed over the order (%)</span>
              <input type="number" inputMode="decimal" min={0} max={100} step="any" className={`${fieldClass} mt-1`} value={over} onChange={(e) => setOver(e.target.value)} />
            </label>
            <label className="block text-sm text-fg">
              <span className="font-medium">Fewest days of life left</span>
              <input type="number" inputMode="numeric" min={0} step={1} className={`${fieldClass} mt-1`} value={days} onChange={(e) => setDays(e.target.value)} />
            </label>
          </div>
          <div className="flex gap-2">
            <button type="submit" className={primaryClass} disabled={busy}>Save the rule</button>
            <button type="button" className={buttonClass} onClick={close}>Back</button>
          </div>
        </form>
      )}
    </section>
  );
}
