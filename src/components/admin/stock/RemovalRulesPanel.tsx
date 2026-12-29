'use client';

import { Tell } from '@/components/feedback/Tell';
import { useId, useState } from 'react';
import {
  copyRemovalRuleToDraftAction,
  publishRemovalRuleAction,
  removalRulesAction,
  retireRemovalRuleAction,
  saveRemovalRuleAction,
} from '@/server/domains/stock/bin-actions';
import type { RemovalRuleView } from '@/server/domains/stock/removal-rules';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { useServerRead } from '@/components/ui/useServerRead';
import { Chip, Field, LoadFailed, Message, attempt, buttonClass, cardClass, fieldClass, primaryClass, type Notice } from '@/components/ui/screen-kit';
import { REMOVAL_METHOD_WORDS } from '@/lib/bins-removal';
import { TRACKING_WORDS, type TrackingKind } from '@/lib/lots';
import type { Choice } from '@/lib/payment-options';

const STATE_TONE = { draft: 'amber', active: 'green', retired: 'gray' } as const;
const STATE_WORDS = { draft: 'Draft', active: 'In use', retired: 'Stopped' } as const;
const CHANNELS: [string, string][] = [['ecommerce', 'Web shop'], ['sales_order', 'Sales orders'], ['pos_cash_sale', 'Cash sales'], ['sales_invoice', 'Sales invoices'], ['van', 'Van sales'], ['transfer', 'Transfers']];

const whenWords = (r: RemovalRuleView): string[] => {
  const out: string[] = [];
  if (r.conditions.productIds !== undefined) out.push(`${String(r.conditions.productIds.length)} product${r.conditions.productIds.length === 1 ? '' : 's'}`);
  if (r.conditions.categoryIds !== undefined) out.push(`${String(r.conditions.categoryIds.length)} categor${r.conditions.categoryIds.length === 1 ? 'y' : 'ies'}`);
  if (r.conditions.tracking !== undefined) out.push(r.conditions.tracking.map((t) => TRACKING_WORDS[t].toLowerCase()).join(', '));
  if (r.conditions.channels !== undefined) out.push(r.conditions.channels.map((c) => (CHANNELS.find(([id]) => id === c)?.[1] ?? c).toLowerCase()).join(', '));
  if (r.conditions.customerIds !== undefined) out.push(`${String(r.conditions.customerIds.length)} customer${r.conditions.customerIds.length === 1 ? '' : 's'}`);
  return out.length === 0 ? ['Every product and sale'] : out;
};

/**
 * Which stock goes first when it is taken out: written as drafts, then published. The first rule in order that fits the line decides;
 * a line no rule fits is taken soonest expiry first when the product is dated, oldest first when it has batches, and from the
 * nearest bin otherwise. Design: docs/architecture/bins-and-putaway.md §11.1.
 */
export function RemovalRulesPanel({ can }: { can: { manage: boolean } }) {
  const [stopped, setStopped] = useState(false);
  const { value, reload } = useServerRead(() => removalRulesAction({ state: stopped ? 'retired' : '' }), String(stopped));
  const [notice, setNotice] = useState<Notice>(null);
  const [editing, setEditing] = useState<RemovalRuleView | 'new' | null>(null);

  const act = async (run: () => Promise<{ ok: true } | { ok: false; error: string }>, words: string) => {
    const res = await attempt(run());
    if (!res.ok) setNotice({ kind: 'error', text: res.error });
    else {
      setNotice({ kind: 'ok', text: words });
      reload();
    }
  };

  let body: React.ReactNode;
  if (value === null) body = <p className="text-sm text-fg-muted" aria-busy="true">Loading…</p>;
  else if (!value.ok) body = <LoadFailed error={value.error} />;
  else if (value.data.rules.length === 0) body = <p className="rounded-xl border border-dashed border-line p-6 text-center text-sm text-fg-muted">{stopped ? 'No rule has been stopped.' : 'No rules yet. Stock is taken soonest expiry first, then from the nearest bin.'}</p>;
  else body = (
        <ul className="space-y-2" aria-label="Removal rules">
          {value.data.rules.map((r) => (
            <li key={r.id} className={`${cardClass} space-y-2`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-bold text-fg-strong">
                  <span className="mr-2 tabular-nums text-fg-muted">{r.sequence}</span>
                  {r.name} <Chip tone={STATE_TONE[r.state]}>{STATE_WORDS[r.state]}</Chip>
                </p>
                {can.manage ? (
                  <span className="flex flex-wrap gap-2">
                    {r.state === 'draft' ? <button type="button" className={buttonClass} onClick={() => setEditing(r)}>Change</button> : null}
                    {r.state === 'draft' ? <button type="button" className={primaryClass} onClick={() => void act(() => publishRemovalRuleAction(r.id), `${r.name} is in use.`)}>Publish</button> : null}
                    {r.state !== 'draft' ? <button type="button" className={buttonClass} onClick={() => void act(() => copyRemovalRuleToDraftAction(r.id), 'A draft was made. Change it and publish it to replace this rule.')}>Copy to a draft</button> : null}
                    {r.state === 'active' ? <button type="button" className={buttonClass} onClick={() => void act(() => retireRemovalRuleAction(r.id, 'Stopped from the screen'), `${r.name} is stopped.`)}>Stop</button> : null}
                  </span>
                ) : null}
              </div>
              <p className="text-sm text-fg">{REMOVAL_METHOD_WORDS[r.method].label}{r.oneLot ? ', one batch for the whole line' : ''}</p>
              <p className="text-xs text-fg-muted">For: {whenWords(r).join(' · ')}</p>
            </li>
          ))}
        </ul>
  );
  return (
    <div className="space-y-4">
      <Message notice={notice} />
      <p className="text-sm text-fg-muted">
        When stock is taken out for a sale, a delivery or a transfer, these rules run from the lowest order and the first that fits the line decides which bin and batch it comes from.
      </p>
      {can.manage && editing === null ? (
        <div>
          <button type="button" className={primaryClass} onClick={() => setEditing('new')}>New rule</button>
        </div>
      ) : null}
      {editing === null ? null : (
        <RuleForm
          key={editing === 'new' ? 'new' : editing.id}
          rule={editing === 'new' ? null : editing}
          onCancel={() => setEditing(null)}
          onSaved={(words) => {
            setEditing(null);
            setNotice({ kind: 'ok', text: words });
            reload();
          }}
        />
      )}
      {body}
      <label className="flex min-h-10 items-center gap-2 text-sm text-fg">
        <input type="checkbox" checked={stopped} onChange={(e) => setStopped(e.target.checked)} />
        Show stopped rules instead
      </label>
    </div>
  );
}

function RuleForm({ rule, onCancel, onSaved }: { rule: RemovalRuleView | null; onCancel: () => void; onSaved: (words: string) => void }) {
  const uid = useId();
  const [name, setName] = useState(rule?.name ?? '');
  const [sequence, setSequence] = useState(String(rule?.sequence ?? 100));
  const [method, setMethod] = useState<Choice | null>(rule === null ? null : { id: rule.method, label: REMOVAL_METHOD_WORDS[rule.method].label });
  const [oneLot, setOneLot] = useState(rule?.oneLot ?? false);
  const [tracking, setTracking] = useState<TrackingKind[]>([...(rule?.conditions.tracking ?? [])]);
  const [channels, setChannels] = useState<string[]>([...(rule?.conditions.channels ?? [])]);
  const [products, setProducts] = useState<Choice[]>((rule?.conditions.productIds ?? []).map((id) => ({ id, label: id })));
  const [pick, setPick] = useState<Choice | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const toggle = <T extends string>(list: T[], v: T): T[] => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

  const save = async () => {
    setBusy(true);
    setProblem(null);
    const res = await attempt(saveRemovalRuleAction(rule?.id ?? null, { name, sequence, method: method?.id, oneLot, conditions: { ...(tracking.length > 0 ? { tracking } : {}), ...(channels.length > 0 ? { channels } : {}), ...(products.length > 0 ? { productIds: products.map((p) => p.id) } : {}) } }));
    setBusy(false);
    if (!res.ok) setProblem(res.error);
    else onSaved('The rule is saved as a draft. Publish it to use it.');
  };

  return (
    <form className={`${cardClass} space-y-4`} aria-label="Removal rule" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field id={`${uid}-name`} label="Name"><input id={`${uid}-name`} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} className={fieldClass} autoComplete="off" required /></Field>
        <Field id={`${uid}-seq`} label="Order (lowest runs first)"><input id={`${uid}-seq`} value={sequence} inputMode="numeric" onChange={(e) => setSequence(e.target.value)} className={fieldClass} autoComplete="off" /></Field>
        <div className="lg:col-span-2"><ChoicePicker label="Which stock goes first" source="stock-removal-methods" choice={method} onChoice={setMethod} placeholder="Choose" required /></div>
      </div>
      <fieldset className="space-y-2">
        <legend className="text-xs font-semibold text-fg">Only for</legend>
        <div className="flex flex-wrap gap-x-5 gap-y-1">
          {(['none', 'lot', 'lot_expiry'] as TrackingKind[]).map((t) => (
            <label key={t} className="flex min-h-10 items-center gap-2 text-sm text-fg"><input type="checkbox" checked={tracking.includes(t)} onChange={() => setTracking(toggle(tracking, t))} />{TRACKING_WORDS[t]}</label>
          ))}
        </div>
        <div className="flex flex-wrap gap-x-5 gap-y-1">
          {CHANNELS.map(([id, label]) => (
            <label key={id} className="flex min-h-10 items-center gap-2 text-sm text-fg"><input type="checkbox" checked={channels.includes(id)} onChange={() => setChannels(toggle(channels, id))} />{label}</label>
          ))}
        </div>
        <div className="grid grid-cols-1 items-end gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
          <ChoicePicker label="Add a product" source="stock-products" choice={pick} onChoice={(c) => { if (c !== null) { setProducts((all) => (all.some((p) => p.id === c.id) ? all : [...all, c])); setPick(null); } }} placeholder="Search a product by name or SKU" />
        </div>
        {products.length === 0 ? <p className="text-xs text-fg-muted">Nothing chosen means every product, every channel and every kind of tracking.</p> : (
          <ul className="flex flex-wrap gap-2" aria-label="Products the rule is for">
            {products.map((p) => (
              <li key={p.id}><button type="button" className={buttonClass} onClick={() => setProducts((all) => all.filter((x) => x.id !== p.id))} aria-label={`Remove ${p.label}`}>{p.label} ×</button></li>
            ))}
          </ul>
        )}
      </fieldset>
      <label className="flex min-h-10 items-center gap-2 text-sm text-fg">
        <input type="checkbox" checked={oneLot} onChange={(e) => setOneLot(e.target.checked)} />
        A whole line must come from one batch (the line is short if no single batch covers it)
      </label>
      <Tell kind="error" title={problem} />
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={primaryClass} disabled={busy}>{busy ? 'Saving…' : 'Save as a draft'}</button>
        <button type="button" className={buttonClass} onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
