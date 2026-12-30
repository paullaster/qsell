'use client';

import { LiveRegion } from '@/components/feedback/LiveRegion';
import { Suspense, use, useEffect, useId, useState } from 'react';
import {
  copyPutawayRuleToDraftAction,
  publishPutawayRuleAction,
  productPutawayAction,
  putawayRulesAction,
  retirePutawayRuleAction,
  savePutawayRuleAction,
  setProductPutawayAction,
  simulatePutawayAction,
  startStandardPutawayRulesAction,
} from '@/server/domains/stock/bin-actions';
import type { RuleView } from '@/server/domains/stock/putaway';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import {
  Chip,
  Field,
  LoadFailed,
  Message,
  attempt,
  buttonClass,
  cardClass,
  fieldClass,
  primaryClass,
  type Notice,
} from '@/components/ui/screen-kit';
import {
  DOCUMENT_KINDS,
  PUTAWAY_METHOD_WORDS,
  type DocumentKind,
  type PutawayPart,
  type TraceLine,
} from '@/lib/bins-putaway';
import { STORAGE_CLASS_WORDS } from '@/lib/bins';
import { VelocityCard } from './VelocityCard';
import type { Choice } from '@/lib/payment-options';

export interface RuleRights {
  manage: boolean;
}

const KIND_WORDS: Record<DocumentKind, string> = {
  purchase_receipt: 'Goods from a supplier',
  customer_return: 'Goods returned by a customer',
  transfer_in: 'Goods transferred in',
  count: 'Found at a count',
  other: 'Anything else',
};
const STATE_TONE = { draft: 'amber', active: 'green', retired: 'gray' } as const;
const STATE_WORDS = { draft: 'Draft', active: 'In use', retired: 'Stopped' } as const;

const whenWords = (r: RuleView): string[] => {
  const out: string[] = [];
  if (r.conditions.productIds !== undefined)
    out.push(
      `${String(r.conditions.productIds.length)} product${r.conditions.productIds.length === 1 ? '' : 's'}`,
    );
  if (r.conditions.storageClass !== undefined)
    out.push(`${STORAGE_CLASS_WORDS[r.conditions.storageClass].toLowerCase()} products`);
  if (r.conditions.velocity !== undefined)
    out.push(`sales speed ${r.conditions.velocity.join('/')}`);
  if (r.conditions.documentKinds !== undefined)
    out.push(r.conditions.documentKinds.map((k) => KIND_WORDS[k].toLowerCase()).join(', '));
  if (r.conditions.tracksLots !== undefined)
    out.push(r.conditions.tracksLots ? 'followed by batch' : 'not followed by batch');
  return out.length === 0 ? ['Every product and arrival'] : out;
};

/** The rules that choose the bin arriving stock goes into: written as drafts, tried on an example, then published. */
export function PutawayRulesPanel({ can }: { can: RuleRights }) {
  const [showStopped, setShowStopped] = useState(false);
  // Read after the panel is on the screen: a server function may not be called while a page is first drawn.
  const [request, setRequest] = useState<ReturnType<typeof putawayRulesAction> | null>(null);
  useEffect(() => {
    const t = window.setTimeout(() => setRequest(putawayRulesAction({ state: '' })), 0);
    return () => window.clearTimeout(t);
  }, []);
  const [notice, setNotice] = useState<Notice>(null);
  const reload = (stopped: boolean) =>
    setRequest(putawayRulesAction({ state: stopped ? 'retired' : '' }));

  return (
    <div className="space-y-4">
      <Message notice={notice} />
      <p className="text-sm text-fg-muted">
        When stock arrives in a location that uses bins, these rules run from the lowest order, and
        the first that finds a bin decides. What no rule places goes to the product&apos;s own bin,
        a receiving bin or the unassigned bin.
      </p>
      {can.manage ? (
        <ProductSettingsCard onSaved={(words) => setNotice({ kind: 'ok', text: words })} />
      ) : null}
      {can.manage ? <VelocityCard /> : null}
      <Suspense
        fallback={
          <p className="text-sm text-fg-muted" aria-busy="true">
            Loading…
          </p>
        }
      >
        {request === null ? null : (
          <RulesBody
            request={request}
            can={can}
            onNotice={setNotice}
            onReload={() => reload(showStopped)}
          />
        )}
      </Suspense>
      <label className="flex min-h-10 items-center gap-2 text-sm text-fg">
        <input
          type="checkbox"
          checked={showStopped}
          onChange={(e) => {
            setShowStopped(e.target.checked);
            reload(e.target.checked);
          }}
        />
        Show stopped rules instead
      </label>
    </div>
  );
}

function RulesBody({
  request,
  can,
  onNotice,
  onReload,
}: {
  request: ReturnType<typeof putawayRulesAction>;
  can: RuleRights;
  onNotice: (n: Notice) => void;
  onReload: () => void;
}) {
  const result = use(request);
  const [editing, setEditing] = useState<RuleView | 'new' | null>(null);
  const [trying, setTrying] = useState<{ draftId: string | null } | null>(null);
  const [stopping, setStopping] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!result.ok) return <LoadFailed error={result.error} />;
  const rules = result.data.rules;
  const none = rules.every((r) => r.state !== 'active');

  const act = async (call: Promise<{ ok: boolean; error?: string }>, success: string) => {
    setBusy(true);
    onNotice(null);
    const res = await attempt(call);
    setBusy(false);
    if (res.ok) {
      onNotice({ kind: 'ok', text: success });
      setStopping(null);
      onReload();
    } else
      onNotice({
        kind: 'error',
        text: 'error' in res && res.error !== undefined ? res.error : 'Something went wrong.',
      });
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {can.manage && editing === null ? (
          <button
            type="button"
            className={primaryClass}
            onClick={() => {
              onNotice(null);
              setEditing('new');
            }}
          >
            New rule
          </button>
        ) : null}
        {can.manage && none ? (
          <button
            type="button"
            className={buttonClass}
            disabled={busy}
            onClick={() =>
              void act(startStandardPutawayRulesAction(), 'The standard rules are in use.')
            }
          >
            Start with the standard rules
          </button>
        ) : null}
        <button
          type="button"
          className={buttonClass}
          onClick={() => setTrying(trying === null ? { draftId: null } : null)}
        >
          Try it on an example
        </button>
      </div>

      {can.manage && editing !== null ? (
        <section
          className={`${cardClass} space-y-3`}
          aria-label={editing === 'new' ? 'New rule' : `Edit ${editing.name}`}
        >
          <h3 className="text-sm font-bold text-fg-strong">
            {editing === 'new' ? 'New put-away rule' : `Change ${editing.name}`}
          </h3>
          <RuleForm
            key={editing === 'new' ? 'new' : editing.id}
            rule={editing === 'new' ? null : editing}
            onCancel={() => setEditing(null)}
            onSaved={() => {
              setEditing(null);
              onNotice({
                kind: 'ok',
                text: 'Saved as a draft. Try it, then publish it to put it to use.',
              });
              onReload();
            }}
          />
        </section>
      ) : null}

      {trying === null ? null : (
        <section className={`${cardClass} space-y-3`} aria-label="Try it on an example">
          <h3 className="text-sm font-bold text-fg-strong">Try it on an example</h3>
          <TryIt
            draftId={trying.draftId}
            drafts={rules.filter((r) => r.state === 'draft')}
            onClose={() => setTrying(null)}
          />
        </section>
      )}

      <ol className="space-y-2" aria-label="Put-away rules">
        {rules.map((r) => (
          <li key={r.id} className="rounded-xl border border-line bg-surface-raised p-3 sm:p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-bold break-words text-fg-strong">
                  <span className="mr-2 font-mono text-xs font-normal text-fg-muted">
                    {r.sequence}
                  </span>
                  {r.name}
                </p>
                <p className="mt-1 text-sm text-fg">
                  {PUTAWAY_METHOD_WORDS[r.method].label}
                  <span className="text-fg-muted"> · for {whenWords(r).join('; ')}</span>
                </p>
                <p className="mt-1.5 flex flex-wrap gap-1.5">
                  <Chip tone={STATE_TONE[r.state]}>{STATE_WORDS[r.state]}</Chip>
                  <Chip tone="gray">{r.locationCode ?? 'Every location'}</Chip>
                  {r.target.pathPrefix === undefined ? null : (
                    <Chip tone="gray">Only under {r.target.pathPrefix}</Chip>
                  )}
                  {r.constraints.respectCapacity &&
                  r.constraints.respectClass &&
                  r.constraints.respectMixing ? null : (
                    <Chip tone="amber">A safeguard is off: {r.constraintReason ?? ''}</Chip>
                  )}
                  {r.replacesId === null ? null : <Chip tone="sky">Replaces a rule in use</Chip>}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {r.state === 'draft' && can.manage ? (
                  <>
                    <button
                      type="button"
                      className={buttonClass}
                      disabled={busy}
                      onClick={() => setEditing(r)}
                      aria-label={`Change ${r.name}`}
                    >
                      Change
                    </button>
                    <button
                      type="button"
                      className={buttonClass}
                      disabled={busy}
                      onClick={() => setTrying({ draftId: r.id })}
                      aria-label={`Try ${r.name}`}
                    >
                      Try it
                    </button>
                    <button
                      type="button"
                      className={primaryClass}
                      disabled={busy}
                      onClick={() =>
                        void act(publishPutawayRuleAction(r.id), `${r.name} is in use.`)
                      }
                      aria-label={`Publish ${r.name}`}
                    >
                      Publish
                    </button>
                    <button
                      type="button"
                      className={buttonClass}
                      disabled={busy}
                      onClick={() => setStopping(r.id)}
                      aria-label={`Discard ${r.name}`}
                    >
                      Discard
                    </button>
                  </>
                ) : null}
                {r.state === 'active' && can.manage ? (
                  <>
                    <button
                      type="button"
                      className={buttonClass}
                      disabled={busy}
                      onClick={() =>
                        void act(
                          copyPutawayRuleToDraftAction(r.id),
                          'A draft copy is ready to change.',
                        )
                      }
                      aria-label={`Copy ${r.name} to a draft`}
                    >
                      Copy to a draft
                    </button>
                    <button
                      type="button"
                      className={buttonClass}
                      disabled={busy}
                      onClick={() => setStopping(r.id)}
                      aria-label={`Stop ${r.name}`}
                    >
                      Stop
                    </button>
                  </>
                ) : null}
              </div>
            </div>
            {stopping === r.id ? (
              <StopForm
                name={r.name}
                busy={busy}
                onCancel={() => setStopping(null)}
                onStop={(reason) =>
                  void act(retirePutawayRuleAction(r.id, reason), `${r.name} is stopped.`)
                }
              />
            ) : null}
          </li>
        ))}
      </ol>
      {rules.length === 0 ? (
        <p className="rounded-xl border border-dashed border-line p-6 text-center text-sm text-fg-muted">
          No rules here. Stock goes to the product&apos;s own bin, a receiving bin or the unassigned
          bin.
        </p>
      ) : null}
    </div>
  );
}

/** The class of bin a product needs, and how fast it sells: what the rules look at. */
function ProductSettingsCard({ onSaved }: { onSaved: (words: string) => void }) {
  const [product, setProduct] = useState<Choice | null>(null);
  const [storage, setStorage] = useState<Choice | null>(null);
  const [speed, setSpeed] = useState<string>('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);

  const choose = async (c: Choice | null) => {
    setProduct(c);
    setNotice(null);
    if (c === null) return;
    const res = await attempt(productPutawayAction(c.id));
    if (res.ok && 'data' in res) {
      setStorage(
        res.data.storageClass === null
          ? null
          : { id: res.data.storageClass, label: STORAGE_CLASS_WORDS[res.data.storageClass] },
      );
      setSpeed(res.data.velocityClass ?? '');
    } else
      setNotice({
        kind: 'error',
        text: 'error' in res ? res.error : 'Could not read the product.',
      });
  };
  const save = async () => {
    if (product === null) return;
    setBusy(true);
    const res = await attempt(
      setProductPutawayAction(product.id, {
        storageClass: storage?.id ?? '',
        velocityClass: speed,
      }),
    );
    setBusy(false);
    if (res.ok) onSaved(`${product.label} is saved.`);
    else setNotice({ kind: 'error', text: res.error });
  };

  return (
    <details className={cardClass}>
      <summary className="cursor-pointer text-sm font-bold text-fg-strong">
        What a product needs from its bin
      </summary>
      <div className="mt-3 space-y-3">
        <Message notice={notice} />
        <div className="grid gap-3 sm:grid-cols-3">
          <ChoicePicker
            label="Product"
            source="stock-products"
            choice={product}
            onChoice={(c) => void choose(c)}
            placeholder="Choose a product"
          />
          <ChoicePicker
            label="Needs a bin of class"
            source="stock-storage-classes"
            choice={storage}
            onChoice={setStorage}
            placeholder="Any"
            clearable
          />
          <div>
            <p className="mb-1 text-xs font-semibold text-fg">How fast it sells</p>
            <div className="flex flex-wrap gap-2" role="group" aria-label="How fast it sells">
              {(['', 'A', 'B', 'C'] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  aria-pressed={speed === s}
                  className={speed === s ? primaryClass : buttonClass}
                  onClick={() => setSpeed(s)}
                >
                  {s === '' ? 'Not set' : s}
                </button>
              ))}
            </div>
          </div>
        </div>
        <button
          type="button"
          className={primaryClass}
          disabled={busy || product === null}
          onClick={() => void save()}
        >
          {busy ? 'Saving…' : 'Save'}
        </button>
      </div>
    </details>
  );
}

function StopForm({
  name,
  busy,
  onCancel,
  onStop,
}: {
  name: string;
  busy: boolean;
  onCancel: () => void;
  onStop: (reason: string) => void;
}) {
  const uid = useId();
  const [reason, setReason] = useState('');
  return (
    <form
      className="mt-3 space-y-2 border-t border-line pt-3"
      aria-label={`Stop ${name}`}
      onSubmit={(e) => {
        e.preventDefault();
        onStop(reason);
      }}
    >
      <Field id={`${uid}-why`} label={`Why is ${name} being stopped?`}>
        <input
          id={`${uid}-why`}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          className={`${fieldClass} max-w-md`}
          maxLength={200}
          autoComplete="off"
          autoFocus
        />
      </Field>
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={primaryClass} disabled={busy || reason.trim() === ''}>
          Yes, stop it
        </button>
        <button type="button" className={buttonClass} onClick={onCancel} disabled={busy}>
          Keep it
        </button>
      </div>
    </form>
  );
}

const SPEEDS = ['A', 'B', 'C'] as const;

function RuleForm({
  rule,
  onCancel,
  onSaved,
}: {
  rule: RuleView | null;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const uid = useId();
  const [name, setName] = useState(rule?.name ?? '');
  const [sequence, setSequence] = useState(String(rule?.sequence ?? 100));
  const [method, setMethod] = useState<Choice | null>(
    rule === null ? null : { id: rule.method, label: PUTAWAY_METHOD_WORDS[rule.method].label },
  );
  const startLocation = rule?.locationId ?? null;
  const [place, setPlace] = useState<Choice | null>(
    startLocation === null ? null : { id: startLocation, label: rule?.locationCode ?? 'Location' },
  );
  const [bin, setBin] = useState<Choice | null>(null);
  const [path, setPath] = useState(rule?.target.pathPrefix ?? '');
  const [productClass, setProductClass] = useState<Choice | null>(
    rule?.conditions.storageClass === undefined
      ? null
      : {
          id: rule.conditions.storageClass,
          label: STORAGE_CLASS_WORDS[rule.conditions.storageClass],
        },
  );
  const [binClass, setBinClass] = useState<Choice | null>(
    rule?.target.storageClass === undefined
      ? null
      : { id: rule.target.storageClass, label: STORAGE_CLASS_WORDS[rule.target.storageClass] },
  );
  const [speeds, setSpeeds] = useState<string[]>([...(rule?.conditions.velocity ?? [])]);
  const [kinds, setKinds] = useState<string[]>([...(rule?.conditions.documentKinds ?? [])]);
  const [capacity, setCapacity] = useState(rule?.constraints.respectCapacity ?? true);
  const [klass, setKlass] = useState(rule?.constraints.respectClass ?? true);
  const [mixing, setMixing] = useState(rule?.constraints.respectMixing ?? true);
  const [reason, setReason] = useState(rule?.constraintReason ?? '');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const off = !(capacity && klass && mixing);
  const toggle = (list: string[], set: (v: string[]) => void, id: string) =>
    set(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);

  const submit = async () => {
    setBusy(true);
    setNotice(null);
    const res = await attempt(
      savePutawayRuleAction(rule?.id ?? '', {
        name,
        sequence,
        method: method?.id,
        locationId: place?.id ?? '',
        conditions: {
          productIds: rule?.conditions.productIds ?? [],
          storageClass: productClass?.id ?? '',
          velocity: speeds,
          documentKinds: kinds,
        },
        target: {
          pathPrefix: path,
          storageClass: binClass?.id ?? '',
          binIds:
            method?.id === 'fixed_bin' && bin !== null ? [bin.id] : (rule?.target.binIds ?? []),
        },
        respectCapacity: capacity,
        respectClass: klass,
        respectMixing: mixing,
        constraintReason: reason,
      }),
    );
    setBusy(false);
    if (res.ok) onSaved();
    else setNotice({ kind: 'error', text: res.error });
  };

  return (
    <form
      className="space-y-3"
      aria-label={rule === null ? 'New rule' : `Change ${rule.name}`}
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <Message notice={notice} />
      <div className="grid gap-3 sm:grid-cols-3">
        <Field id={`${uid}-name`} label="Name">
          <input
            id={`${uid}-name`}
            value={name}
            onChange={(e) => setName(e.target.value)}
            className={fieldClass}
            maxLength={80}
            autoComplete="off"
            autoFocus
          />
        </Field>
        <Field id={`${uid}-seq`} label="Order" hint="Rules run from the lowest.">
          <input
            id={`${uid}-seq`}
            value={sequence}
            onChange={(e) => setSequence(e.target.value)}
            className={fieldClass}
            inputMode="numeric"
            autoComplete="off"
          />
        </Field>
        <ChoicePicker
          label="Which location"
          source="stock-locations"
          choice={place}
          onChoice={setPlace}
          placeholder="Every location"
          clearable
        />
      </div>
      <ChoicePicker
        label="How it picks a bin"
        source="stock-putaway-methods"
        choice={method}
        onChoice={setMethod}
        placeholder="Choose a method"
        required
      />
      {method?.id === 'fixed_bin' && place === null ? (
        <p className="text-xs text-fg-muted">Choose the location to name a bin.</p>
      ) : null}
      {method?.id === 'fixed_bin' && place !== null ? (
        <div className="max-w-sm">
          <ChoicePicker
            key={place.id}
            label="The bin"
            source="stock-bins"
            filters={{ location: place.id, for: 'putaway' }}
            choice={bin}
            onChoice={setBin}
            placeholder="Choose a bin"
            required
          />
        </div>
      ) : null}

      <fieldset className="space-y-2 rounded-lg border border-line p-3">
        <legend className="px-1 text-xs font-semibold text-fg">
          When it applies (leave empty for everything)
        </legend>
        <div className="grid gap-3 sm:grid-cols-2">
          <ChoicePicker
            label="Products that need"
            source="stock-storage-classes"
            choice={productClass}
            onChoice={setProductClass}
            placeholder="Any storage class"
            clearable
          />
          <div>
            <p className="mb-1 text-xs font-semibold text-fg">Sales speed</p>
            <div className="flex flex-wrap gap-2" role="group" aria-label="Sales speed">
              {SPEEDS.map((s) => (
                <button
                  key={s}
                  type="button"
                  aria-pressed={speeds.includes(s)}
                  className={speeds.includes(s) ? primaryClass : buttonClass}
                  onClick={() => toggle(speeds, setSpeeds, s)}
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        </div>
        <div>
          <p className="mb-1 text-xs font-semibold text-fg">Kind of arrival</p>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Kind of arrival">
            {DOCUMENT_KINDS.map((k) => (
              <button
                key={k}
                type="button"
                aria-pressed={kinds.includes(k)}
                className={kinds.includes(k) ? primaryClass : buttonClass}
                onClick={() => toggle(kinds, setKinds, k)}
              >
                {KIND_WORDS[k]}
              </button>
            ))}
          </div>
        </div>
      </fieldset>

      <fieldset className="space-y-2 rounded-lg border border-line p-3">
        <legend className="px-1 text-xs font-semibold text-fg">
          Where it looks (leave empty for the whole location)
        </legend>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field
            id={`${uid}-path`}
            label="Only this part of the layout"
            hint="Written like A or A/03."
          >
            <input
              id={`${uid}-path`}
              value={path}
              onChange={(e) => setPath(e.target.value)}
              className={fieldClass}
              maxLength={60}
              autoComplete="off"
            />
          </Field>
          <ChoicePicker
            label="Only bins of this class"
            source="stock-storage-classes"
            choice={binClass}
            onChoice={setBinClass}
            placeholder="Any"
            clearable
          />
        </div>
      </fieldset>

      <fieldset className="space-y-1">
        <legend className="text-xs font-semibold text-fg">Safeguards</legend>
        <label className="flex min-h-10 items-center gap-2 text-sm text-fg">
          <input
            type="checkbox"
            checked={capacity}
            onChange={(e) => setCapacity(e.target.checked)}
          />
          Never put more in a bin than it holds
        </label>
        <label className="flex min-h-10 items-center gap-2 text-sm text-fg">
          <input type="checkbox" checked={klass} onChange={(e) => setKlass(e.target.checked)} />
          Keep products that need cold or secure storage in the right bins
        </label>
        <label className="flex min-h-10 items-center gap-2 text-sm text-fg">
          <input type="checkbox" checked={mixing} onChange={(e) => setMixing(e.target.checked)} />
          Keep to what each bin allows to be mixed
        </label>
        {off ? (
          <Field
            id={`${uid}-why`}
            label="Why is a safeguard off?"
            hint="A bin can be overfilled or hold the wrong thing without it."
          >
            <input
              id={`${uid}-why`}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className={`${fieldClass} max-w-md`}
              maxLength={200}
              autoComplete="off"
            />
          </Field>
        ) : null}
      </fieldset>

      <div className="flex flex-wrap gap-2">
        <button type="submit" className={primaryClass} disabled={busy}>
          {busy ? 'Saving…' : 'Save as a draft'}
        </button>
        <button type="button" className={buttonClass} onClick={onCancel} disabled={busy}>
          Cancel
        </button>
      </div>
    </form>
  );
}

interface TryResult {
  parts: PutawayPart[];
  unplaced: number;
  trace: TraceLine[];
  rules: number;
}

/** Asks the rules where an arrival would go, and shows what each rule did. Nothing is moved. */
function TryIt({
  draftId,
  drafts,
  onClose,
}: {
  draftId: string | null;
  drafts: RuleView[];
  onClose: () => void;
}) {
  const uid = useId();
  const [place, setPlace] = useState<Choice | null>(null);
  const [product, setProduct] = useState<Choice | null>(null);
  const [quantity, setQuantity] = useState('');
  const [lot, setLot] = useState('');
  const [kind, setKind] = useState<DocumentKind>('purchase_receipt');
  const [withDraft, setWithDraft] = useState(draftId !== null);
  const [result, setResult] = useState<TryResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const draft = drafts.find((d) => d.id === draftId);

  const run = async () => {
    setBusy(true);
    setNotice(null);
    const res = await attempt(
      simulatePutawayAction(place?.id ?? '', {
        productId: product?.id,
        quantity,
        lotCode: lot,
        documentKind: kind,
        tryDraftId: withDraft ? (draftId ?? '') : '',
      }),
    );
    setBusy(false);
    if (res.ok && 'data' in res) setResult(res.data);
    else setNotice({ kind: 'error', text: 'error' in res ? res.error : 'Something went wrong.' });
  };

  return (
    <form
      className="space-y-3"
      aria-label="Try an arrival"
      onSubmit={(e) => {
        e.preventDefault();
        void run();
      }}
    >
      <Message notice={notice} />
      <div className="grid gap-3 sm:grid-cols-2">
        <ChoicePicker
          label="Location"
          source="stock-locations"
          choice={place}
          onChoice={setPlace}
          placeholder="Choose a location"
          required
        />
        <ChoicePicker
          label="Product"
          source="stock-products"
          choice={product}
          onChoice={setProduct}
          placeholder="Choose a product"
          required
        />
        <Field id={`${uid}-q`} label="How many arrive">
          <input
            id={`${uid}-q`}
            value={quantity}
            onChange={(e) => setQuantity(e.target.value)}
            className={fieldClass}
            inputMode="decimal"
            autoComplete="off"
          />
        </Field>
        <Field id={`${uid}-lot`} label="Batch (if it has one)">
          <input
            id={`${uid}-lot`}
            value={lot}
            onChange={(e) => setLot(e.target.value)}
            className={fieldClass}
            maxLength={40}
            autoComplete="off"
          />
        </Field>
      </div>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Kind of arrival">
        {DOCUMENT_KINDS.map((k) => (
          <button
            key={k}
            type="button"
            aria-pressed={kind === k}
            className={kind === k ? primaryClass : buttonClass}
            onClick={() => setKind(k)}
          >
            {KIND_WORDS[k]}
          </button>
        ))}
      </div>
      {draft === undefined ? null : (
        <label className="flex min-h-10 items-center gap-2 text-sm text-fg">
          <input
            type="checkbox"
            checked={withDraft}
            onChange={(e) => setWithDraft(e.target.checked)}
          />
          Include the draft {draft.name}, in its place in the order
        </label>
      )}
      <div className="flex flex-wrap gap-2">
        <button
          type="submit"
          className={primaryClass}
          disabled={busy || place === null || product === null || quantity.trim() === ''}
        >
          {busy ? 'Working…' : 'Where would it go?'}
        </button>
        <button type="button" className={buttonClass} onClick={onClose}>
          Close
        </button>
      </div>
      {result === null ? null : (
        <LiveRegion as="div"
          className="space-y-2 rounded-xl border border-line bg-surface-sunken p-3 text-sm"
          kind="status"
        >
          {result.rules === 0 ? (
            <p className="text-fg-muted">
              There are no rules in use for this location, so stock goes to the product&apos;s own
              bin, a receiving bin or the unassigned bin.
            </p>
          ) : null}
          {result.parts.length === 0 && result.rules > 0 ? (
            <p className="font-semibold text-fg-strong">No rule found a place for it.</p>
          ) : null}
          <ul className="space-y-1">
            {result.parts.map((p) => (
              <li key={`${p.binId}-${p.ruleId}`}>
                <span className="font-semibold text-fg-strong">{String(p.quantity)}</span> to{' '}
                <span className="font-mono">{p.fullCode}</span>{' '}
                <span className="text-fg-muted">
                  · {p.ruleName}: {p.why}
                </span>
              </li>
            ))}
          </ul>
          {result.unplaced > 0 ? (
            <p className="text-fg">
              {String(result.unplaced)} would go to the product&apos;s own bin, a receiving bin or
              the unassigned bin.
            </p>
          ) : null}
          {result.trace.length === 0 ? null : (
            <details>
              <summary className="cursor-pointer text-xs font-semibold text-fg">
                What each rule did
              </summary>
              <ol className="mt-1 space-y-0.5 text-xs text-fg-muted">
                {result.trace.map((t) => (
                  <li key={`${String(t.ruleId)}-${t.note}`}>
                    {t.ruleName}: {t.note}
                    {t.applied ? ` (${String(t.considered)} bins considered)` : ''}
                  </li>
                ))}
              </ol>
            </details>
          )}
        </LiveRegion>
      )}
    </form>
  );
}
