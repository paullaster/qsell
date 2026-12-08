'use client';

import { use, useState } from 'react';
import { SegmentedChoice } from '@/components/ui/SegmentedChoice';
import { attempt, buttonClass, cardClass, Chip, fieldClass, LoadFailed, Message, PageHeader, primaryClass, type Notice } from '@/components/ui/screen-kit';
import { GAIN_COST_RULES, type AdjustmentPolicy, type GainCostRule, type ReasonDirection } from '@/lib/stock-adjustments';
import {
  saveAdjustmentPolicyAction,
  saveAdjustmentReasonAction,
  setAdjustmentReasonActiveAction,
  type AdjustmentSettingsView,
  type stockAdjustmentSettingsAction,
} from '@/server/domains/stock/adjustment-actions';

type Loaded = Awaited<ReturnType<typeof stockAdjustmentSettingsAction>>;

const COST_WORDS: Record<GainCostRule, string> = { item_cost: 'The item’s cost', entered: 'Typed each time', entered_or_item: 'Typed, or the item’s cost' };
const COST_OPTIONS = GAIN_COST_RULES.map((value) => ({ value, label: COST_WORDS[value] }));
const DIRECTIONS = [
  { value: 'gain', label: 'Stock added' },
  { value: 'loss', label: 'Stock lost' },
  { value: 'either', label: 'Either' },
] as const satisfies readonly { value: ReasonDirection; label: string }[];
const DIRECTION_WORDS: Record<ReasonDirection, string> = { gain: 'Stock added', loss: 'Stock lost', either: 'Either way' };

export function AdjustmentRulesClient({ firstPromise }: { firstPromise: ReturnType<typeof stockAdjustmentSettingsAction> }) {
  const res: Loaded = use(firstPromise);
  return res.ok ? <Body initial={res.data} /> : <LoadFailed error={res.error} />;
}

function Body({ initial }: { initial: AdjustmentSettingsView }) {
  return (
    <div className="max-w-4xl space-y-5">
      <PageHeader title="Adjustment rules" intro="When a second person has to agree to a stock adjustment, what may be typed, and the reasons people choose from." />
      <PolicyForm initial={initial.policy} />
      <Reasons initial={initial.reasons} />
    </div>
  );
}

function Switch({ label, hint, checked, onChange }: { label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex min-h-10 items-start gap-3 text-sm text-fg">
      <input type="checkbox" className="mt-1" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>
        <span className="font-medium">{label}</span>
        {hint === undefined ? null : <span className="block text-xs text-fg-muted">{hint}</span>}
      </span>
    </label>
  );
}

function PolicyForm({ initial }: { initial: AdjustmentPolicy }) {
  const [p, setP] = useState<AdjustmentPolicy>(initial);
  const [saved, setSaved] = useState<AdjustmentPolicy>(initial);
  const [gain, setGain] = useState(String(initial.approvalGainValue));
  const [loss, setLoss] = useState(String(initial.approvalLossValue));
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const draft = { ...p, approvalGainValue: Number(gain), approvalLossValue: Number(loss) };
  const changed = JSON.stringify(draft) !== JSON.stringify(saved);
  const set = <K extends keyof AdjustmentPolicy>(key: K, value: AdjustmentPolicy[K]) => setP((x) => ({ ...x, [key]: value }));
  const save = async () => {
    setBusy(true);
    setNotice(null);
    const res = await attempt(saveAdjustmentPolicyAction(draft));
    setBusy(false);
    if (!res.ok) setNotice({ kind: 'error', text: res.error });
    else {
      setSaved(res.data);
      setP(res.data);
      setNotice({ kind: 'ok', text: 'Saved. It applies to the next adjustment handed in.' });
    }
  };
  return (
    <section className={`${cardClass} space-y-4`} aria-label="Rules for stock adjustments">
      <Message notice={notice} />
      <div>
        <h2 className="text-sm font-bold text-fg-strong">When a second person has to agree</h2>
        <p className="text-xs text-fg-muted">Write 0 for no limit. A loss that a reason allows for (evaporation, spillage) is left out of the loss that is compared with the limit.</p>
      </div>
      <Switch label="Every adjustment needs approval" checked={p.alwaysApprove} onChange={(v) => set('alwaysApprove', v)} />
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-sm font-medium text-fg">
          Stock added worth more than
          <input type="number" inputMode="decimal" min={0} step="any" className={`${fieldClass} mt-1`} value={gain} onChange={(e) => setGain(e.target.value)} />
        </label>
        <label className="block text-sm font-medium text-fg">
          Stock lost worth more than
          <input type="number" inputMode="decimal" min={0} step="any" className={`${fieldClass} mt-1`} value={loss} onChange={(e) => setLoss(e.target.value)} />
        </label>
      </div>
      <Switch label="The approver must be someone else" hint="Off: the person who made it may approve it." checked={p.approverMustDiffer} onChange={(v) => set('approverMustDiffer', v)} />
      <Switch label="Post as soon as it is ready" hint="Off: an adjustment that needs no approval, or has been approved, waits for someone to post it." checked={p.postWhenReady} onChange={(v) => set('postWhenReady', v)} />

      <div className="space-y-3 border-t border-line pt-4">
        <h2 className="text-sm font-bold text-fg-strong">What may be typed</h2>
        <Switch label="Quantities in other units" hint="A drum, a jerrycan, a carton. Off: only the item’s own unit." checked={p.otherUnits} onChange={(v) => set('otherUnits', v)} />
        <Switch label="Set to what is really there" hint="A measured figure such as a tank dip, with the difference worked out for you." checked={p.allowSetMode} onChange={(v) => set('allowSetMode', v)} />
        <Switch label="A note on every line" checked={p.requireNote} onChange={(v) => set('requireNote', v)} />
        <Switch label="May leave less than is promised to customers" hint="Off: a loss that would take a place below what its orders hold is refused." checked={p.allowBelowReserved} onChange={(v) => set('allowBelowReserved', v)} />
        <SegmentedChoice label="Cost of stock added" value={p.gainCostRule} options={COST_OPTIONS} onChange={(v) => set('gainCostRule', v)} />
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className={primaryClass} disabled={busy || !changed} onClick={() => void save()}>
          {busy ? 'Saving…' : 'Save the rules'}
        </button>
      </div>
    </section>
  );
}

interface ReasonDraft {
  code: string;
  name: string;
  direction: ReasonDirection;
  requiresNote: boolean;
  requiresApproval: boolean;
  allowancePercent: string;
  asWriteOff: boolean;
}
const BLANK: ReasonDraft = { code: '', name: '', direction: 'loss', requiresNote: false, requiresApproval: false, allowancePercent: '0', asWriteOff: false };

function Reasons({ initial }: { initial: AdjustmentSettingsView['reasons'] }) {
  const [rows, setRows] = useState(initial);
  const [editing, setEditing] = useState<ReasonDraft | null>(null);
  const [isNew, setIsNew] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);

  const save = async () => {
    if (editing === null) return;
    setBusy(true);
    setNotice(null);
    const res = await attempt(saveAdjustmentReasonAction({ ...editing, allowancePercent: Number(editing.allowancePercent) }));
    setBusy(false);
    if (!res.ok) {
      setNotice({ kind: 'error', text: res.error });
      return;
    }
    const saved = res.data;
    setRows((all) => (all.some((r) => r.code === saved.code) ? all.map((r) => (r.code === saved.code ? { ...r, ...saved } : r)) : [...all, { ...saved, used: 0 }]));
    setEditing(null);
  };
  const toggle = async (code: string, active: boolean) => {
    const res = await attempt(setAdjustmentReasonActiveAction(code, active));
    if (!res.ok) setNotice({ kind: 'error', text: res.error });
    else setRows((all) => all.map((r) => (r.code === code ? { ...r, isActive: active } : r)));
  };
  const open = (r: AdjustmentSettingsView['reasons'][number]) => {
    setIsNew(false);
    setEditing({ code: r.code, name: r.name, direction: r.direction, requiresNote: r.requiresNote, requiresApproval: r.requiresApproval, allowancePercent: String(r.allowancePercent), asWriteOff: r.asWriteOff });
  };
  const patch = (over: Partial<ReasonDraft>) => setEditing((e) => (e === null ? e : { ...e, ...over }));

  return (
    <section className={`${cardClass} space-y-4`} aria-label="Reasons for stock adjustments">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-fg-strong">Reasons</h2>
          <p className="text-xs text-fg-muted">A reason that has been used is stopped, not deleted, so old adjustments keep their words.</p>
        </div>
        <button type="button" className={buttonClass} onClick={() => { setIsNew(true); setEditing(BLANK); }}>
          Add a reason
        </button>
      </div>
      <Message notice={notice} />
      {editing === null ? null : (
        <form
          aria-label={isNew ? 'New reason' : `Change ${editing.name}`}
          className="space-y-3 rounded-xl border border-line bg-surface p-3"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-sm font-medium text-fg">
              Code
              <input className={`${fieldClass} mt-1 font-mono`} value={editing.code} disabled={!isNew} maxLength={30} onChange={(e) => patch({ code: e.target.value.toUpperCase() })} placeholder="TANK_DIP" />
            </label>
            <label className="block text-sm font-medium text-fg">
              Name
              <input className={`${fieldClass} mt-1`} value={editing.name} maxLength={60} onChange={(e) => patch({ name: e.target.value })} placeholder="Tank dip difference" />
            </label>
          </div>
          <SegmentedChoice label="Used for" value={editing.direction} options={DIRECTIONS} onChange={(direction) => patch({ direction })} />
          <Switch label="Needs a note" checked={editing.requiresNote} onChange={(v) => patch({ requiresNote: v })} />
          <Switch label="Always needs a second person" checked={editing.requiresApproval} onChange={(v) => patch({ requiresApproval: v })} />
          {editing.direction === 'gain' ? null : (
            <>
              <Switch label="Recorded as a write-off" hint="The loss shows with the write-offs in the stock ledger." checked={editing.asWriteOff} onChange={(v) => patch({ asWriteOff: v })} />
              <label className="block max-w-xs text-sm font-medium text-fg">
                Expected loss, as a share of what is on hand (%)
                <input type="number" inputMode="decimal" min={0} max={100} step="any" className={`${fieldClass} mt-1`} value={editing.allowancePercent} onChange={(e) => patch({ allowancePercent: e.target.value })} />
                <span className="mt-1 block text-xs font-normal text-fg-muted">A loss inside this share does not count toward the limit that asks for approval. 0 for none.</span>
              </label>
            </>
          )}
          <div className="flex gap-3">
            <button type="submit" className={primaryClass} disabled={busy}>
              {busy ? 'Saving…' : 'Save the reason'}
            </button>
            <button type="button" className={buttonClass} onClick={() => setEditing(null)}>
              Cancel
            </button>
          </div>
        </form>
      )}
      <ul className="divide-y divide-line">
        {rows.map((r) => (
          <li key={r.code} className="flex flex-wrap items-center justify-between gap-3 py-3" data-reason={r.code}>
            <div className="min-w-0">
              <p className="text-sm font-semibold text-fg-strong">
                {r.name} <span className="font-mono text-xs font-normal text-fg-muted">{r.code}</span>
              </p>
              <p className="text-xs text-fg-muted">
                {DIRECTION_WORDS[r.direction]}
                {r.requiresNote ? ' · needs a note' : ''}
                {r.requiresApproval ? ' · always approved by a second person' : ''}
                {r.asWriteOff ? ' · write-off' : ''}
                {r.allowancePercent > 0 ? ` · ${String(r.allowancePercent)}% expected` : ''}
                {r.used > 0 ? ` · used ${String(r.used)} ${r.used === 1 ? 'time' : 'times'}` : ''}
              </p>
            </div>
            <div className="flex items-center gap-2">
              {r.isActive ? null : <Chip tone="gray">Stopped</Chip>}
              <button type="button" className={buttonClass} onClick={() => open(r)} aria-label={`Change ${r.name}`}>
                Change
              </button>
              <button type="button" className={buttonClass} onClick={() => void toggle(r.code, !r.isActive)} aria-label={`${r.isActive ? 'Stop' : 'Use again'} ${r.name}`}>
                {r.isActive ? 'Stop' : 'Use again'}
              </button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
