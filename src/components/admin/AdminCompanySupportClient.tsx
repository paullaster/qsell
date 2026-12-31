'use client';

import { Tell } from '@/components/feedback/Tell';
import { use, useId, useState } from 'react';
import { ArrowDown, ArrowUp, LifeBuoy, Plus, RotateCcw, Save, Trash2 } from 'lucide-react';
import { type companySupportAction, saveCompanySupportAction } from '@/server/domains/company/actions';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { attempt, LoadFailed } from '@/components/ui/screen-kit';
import { SUPPORT_KIND_META } from '@/lib/support-kinds';
import { has, orElse } from '@/lib/values';
import {
  SUPPORT_CEILINGS,
  SUPPORT_CHANNEL_KINDS,
  SUPPORT_LIMITS,
  SUPPORT_LIMIT_WORDS,
  supportOverLimits,
  type CompanySupportConfig,
  type SupportChannel,
  type SupportLimits,
} from '@/config/company-ui';

const KIND_META = SUPPORT_KIND_META;

const fieldClass =
  'min-h-11 w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm text-fg-strong placeholder:text-fg-faint focus:border-indigo-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/40 aria-invalid:border-red-500 aria-invalid:ring-2 aria-invalid:ring-red-500/30';
const growClass = `${fieldClass} field-sizing-content min-h-24 resize-y leading-relaxed`;
const labelClass = 'mb-1 block text-[11px] font-semibold uppercase tracking-wider text-fg-subtle';
const cardClass = 'space-y-4 rounded-xl border border-line bg-surface-sunken/60 p-4 sm:p-5';
const iconBtnClass =
  'inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-line bg-surface text-fg-muted hover:text-fg-strong disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-indigo-500';
const addBtnClass =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-dashed border-line bg-surface px-4 py-2 text-sm font-medium text-fg-strong hover:border-indigo-500 disabled:opacity-50';

function newId(): string {
  return globalThis.crypto.randomUUID();
}

function move<T>(list: T[], from: number, to: number): T[] {
  if (to < 0 || to >= list.length) return list;
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item as T);
  return next;
}

function Field({
  label,
  hint,
  value,
  max,
  children,
}: {
  label: string;
  hint?: string;
  /** With `max`, the field shows how much of its limit is used. */
  value?: string;
  max?: number;
  children: (props: { id: string; 'aria-describedby'?: string; 'aria-invalid'?: true }) => React.ReactNode;
}) {
  const id = useId();
  const hintId = has(hint) ? `${id}-hint` : undefined;
  const counted = value !== undefined && max !== undefined;
  const used = counted ? value.trim().length : 0;
  const over = counted && used > max;
  const near = counted && !over && used >= max * 0.9;
  const countId = counted ? `${id}-count` : undefined;
  const described = [hintId, countId].filter(has).join(' ');
  return (
    <div>
      <div className="mb-1 flex items-baseline justify-between gap-2">
        <label htmlFor={id} className={`${labelClass} mb-0`}>
          {label}
        </label>
        {counted ? (
          <span
            id={countId}
            className={`shrink-0 text-xs tabular-nums ${over ? 'font-semibold text-red-600' : near ? 'font-medium text-amber-600' : 'text-fg-subtle'}`}
          >
            {over ? `${String(used)} of ${String(max)}, shorten by ${String(used - max)}` : `${String(used)} of ${String(max)}`}
          </span>
        ) : null}
      </div>
      {children({ id, ...(described === '' ? {} : { 'aria-describedby': described }), ...(over ? { 'aria-invalid': true as const } : {}) })}
      {has(hint) ? (
        <p id={hintId} className="mt-1 text-[11px] text-fg-subtle">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

function RowControls({
  index,
  count,
  noun,
  onMove,
  onRemove,
}: {
  index: number;
  count: number;
  noun: string;
  onMove: (to: number) => void;
  onRemove: () => void;
}) {
  const n = index + 1;
  return (
    <div className="flex gap-2">
      <button
        type="button"
        className={iconBtnClass}
        disabled={index === 0}
        onClick={() => onMove(index - 1)}
        aria-label={`Move ${noun} ${n} up`}
      >
        <ArrowUp className="h-4 w-4" aria-hidden="true" />
      </button>
      <button
        type="button"
        className={iconBtnClass}
        disabled={index === count - 1}
        onClick={() => onMove(index + 1)}
        aria-label={`Move ${noun} ${n} down`}
      >
        <ArrowDown className="h-4 w-4" aria-hidden="true" />
      </button>
      <button
        type="button"
        className={`${iconBtnClass} hover:text-red-600`}
        onClick={onRemove}
        aria-label={`Remove ${noun} ${n}`}
      >
        <Trash2 className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}

export function AdminCompanySupportClient({ supportPromise }: { supportPromise: ReturnType<typeof companySupportAction> }) {
  const loaded = use(supportPromise);
  if (!loaded.ok) return <LoadFailed error={loaded.error} />;
  return <SupportForm initial={loaded.data} />;
}

function SupportForm({ initial }: { initial: CompanySupportConfig }) {
  const [support, setSupport] = useState<CompanySupportConfig>(initial);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const L = support.limits;
  const problems = supportOverLimits(support);

  const patch = (next: Partial<CompanySupportConfig>) =>
    setSupport((prev) => ({ ...prev, ...next }));

  const updateChannel = (id: string, changes: Partial<SupportChannel>) =>
    patch({ channels: support.channels.map((c) => (c.id === id ? { ...c, ...changes } : c)) });

  const onSave = async () => {
    setMessage(null);
    setError(null);
    setPending(true);
    const res = await attempt(saveCompanySupportAction(support));
    setPending(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    // Show exactly what was stored (incomplete rows are dropped server-side).
    setSupport(res.data);
    setMessage('Support settings saved. The storefront now shows the changes.');
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="flex items-center gap-2 text-xl font-bold text-fg-strong">
            <LifeBuoy className="h-5 w-5 text-indigo-400" aria-hidden="true" />
            Customer support
          </h2>
          <p className="mt-1 max-w-2xl text-sm text-fg-muted">
            Everything customers see in the storefront help section. Nothing is pre-filled — add
            only what applies to your business. If nothing is added, the help entry is hidden.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void onSave()}
          disabled={pending || problems.length > 0}
          className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-60"
        >
          <Save className="h-4 w-4" aria-hidden="true" />
          {pending ? 'Saving…' : 'Save'}
        </button>
      </div>
      {problems.length > 0 ? (
        <p className="text-sm font-medium text-red-600">
          {problems.length === 1 ? 'One text is' : `${String(problems.length)} texts are`} longer than its limit. Shorten {problems.length === 1 ? 'it' : 'them'} to save; the first is: {problems[0]}
        </p>
      ) : null}

      <div aria-live="polite">
        {message === null ? null : (
          <Tell kind="success" title={message} />
        )}
      </div>
      <Tell kind="error" title={error} />

      <section className={cardClass} aria-labelledby="support-names">
        <h3 id="support-names" className="text-sm font-bold text-fg-strong">
          Section names
        </h3>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field
            label="Support section name"
            hint="Used for the storefront menu, footer and help window title."
            value={support.name}
            max={L.name}
          >
            {(p) => (
              <input
                {...p}
                className={fieldClass}
                value={support.name}
                onChange={(e) => patch({ name: e.target.value })}
              />
            )}
          </Field>
          <Field label="Subtitle (optional)" value={support.subtitle} max={L.subtitle}>
            {(p) => (
              <input
                {...p}
                className={fieldClass}
                value={support.subtitle}
                onChange={(e) => patch({ subtitle: e.target.value })}
              />
            )}
          </Field>
          <Field label="Guarantees heading" value={support.guaranteesTitle} max={L.title}>
            {(p) => (
              <input
                {...p}
                className={fieldClass}
                value={support.guaranteesTitle}
                onChange={(e) => patch({ guaranteesTitle: e.target.value })}
              />
            )}
          </Field>
          <Field label="FAQs heading" value={support.faqsTitle} max={L.title}>
            {(p) => (
              <input
                {...p}
                className={fieldClass}
                value={support.faqsTitle}
                onChange={(e) => patch({ faqsTitle: e.target.value })}
              />
            )}
          </Field>
        </div>
      </section>

      <section className={cardClass} aria-labelledby="support-channels">
        <h3 id="support-channels" className="text-sm font-bold text-fg-strong">
          Contact channels
        </h3>
        <p className="text-xs text-fg-muted">
          Phone, WhatsApp, email, branch locations. {String(support.channels.length)} of {String(L.channels)} used. Rows without a value are discarded on save.
        </p>
        <ul className="space-y-3">
          {support.channels.map((channel, index) => {
            const meta = KIND_META[channel.kind];
            return (
              <li
                key={channel.id}
                className="space-y-3 rounded-lg border border-line bg-surface p-3 sm:p-4"
              >
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <ChoicePicker
                    label="Type"
                    source="support-channel-kinds"
                    choice={{ id: channel.kind, label: meta.label }}
                    onChoice={(c) => updateChannel(channel.id, { kind: SUPPORT_CHANNEL_KINDS.find((k) => k === c?.id) ?? 'other' })}
                    clearable={false}
                  />
                  <Field label="Heading shown to customers" value={channel.label} max={L.label}>
                    {(p) => (
                      <input
                        {...p}
                        className={fieldClass}
                        placeholder={meta.label}
                        value={channel.label}
                        onChange={(e) => updateChannel(channel.id, { label: e.target.value })}
                      />
                    )}
                  </Field>
                  <Field label={meta.valueLabel} value={channel.value} max={L.value}>
                    {(p) => (
                      <input
                        {...p}
                        className={fieldClass}
                        placeholder={meta.placeholder}
                        value={channel.value}
                        onChange={(e) => updateChannel(channel.id, { value: e.target.value })}
                      />
                    )}
                  </Field>
                  <Field label="Note, e.g. opening hours (optional)" value={channel.detail} max={L.detail}>
                    {(p) => (
                      <input
                        {...p}
                        className={fieldClass}
                        value={channel.detail}
                        onChange={(e) => updateChannel(channel.id, { detail: e.target.value })}
                      />
                    )}
                  </Field>
                  {meta.showUrl ? (
                    <div className="sm:col-span-2">
                      <Field
                        label="Link (optional)"
                        hint="Must start with http:// or https://, e.g. a map pin."
                        value={channel.url}
                        max={L.url}
                      >
                        {(p) => (
                          <input
                            {...p}
                            type="url"
                            inputMode="url"
                            className={fieldClass}
                            placeholder="https://"
                            value={channel.url}
                            onChange={(e) => updateChannel(channel.id, { url: e.target.value })}
                          />
                        )}
                      </Field>
                    </div>
                  ) : null}
                </div>
                <RowControls
                  index={index}
                  count={support.channels.length}
                  noun="channel"
                  onMove={(to) => patch({ channels: move(support.channels, index, to) })}
                  onRemove={() =>
                    patch({ channels: support.channels.filter((c) => c.id !== channel.id) })
                  }
                />
              </li>
            );
          })}
        </ul>
        <button
          type="button"
          className={addBtnClass}
          disabled={support.channels.length >= L.channels}
          onClick={() =>
            patch({
              channels: [
                ...support.channels,
                { id: newId(), kind: 'phone', label: '', value: '', detail: '', url: '' },
              ],
            })
          }
        >
          <Plus className="h-4 w-4" aria-hidden="true" /> Add channel
        </button>
      </section>

      <section className={cardClass} aria-labelledby="support-guarantees">
        <h3 id="support-guarantees" className="text-sm font-bold text-fg-strong">
          {orElse(support.guaranteesTitle, 'Guarantees')}
        </h3>
        <p className="text-xs text-fg-muted">{String(support.guarantees.length)} of {String(L.guarantees)} used. Each can run to {String(L.guarantee)} characters.</p>
        <ul className="space-y-3">
          {support.guarantees.map((g, index) => (
            <li
              key={g.id}
              className="space-y-3 rounded-lg border border-line bg-surface p-3 sm:p-4"
            >
              <Field label={`Guarantee ${index + 1}`} value={g.text} max={L.guarantee}>
                {(p) => (
                  <textarea
                    {...p}
                    rows={2}
                    className={growClass}
                    value={g.text}
                    onChange={(e) =>
                      patch({
                        guarantees: support.guarantees.map((x) =>
                          x.id === g.id ? { ...x, text: e.target.value } : x,
                        ),
                      })
                    }
                  />
                )}
              </Field>
              <RowControls
                index={index}
                count={support.guarantees.length}
                noun="guarantee"
                onMove={(to) => patch({ guarantees: move(support.guarantees, index, to) })}
                onRemove={() =>
                  patch({ guarantees: support.guarantees.filter((x) => x.id !== g.id) })
                }
              />
            </li>
          ))}
        </ul>
        <button
          type="button"
          className={addBtnClass}
          disabled={support.guarantees.length >= L.guarantees}
          onClick={() => patch({ guarantees: [...support.guarantees, { id: newId(), text: '' }] })}
        >
          <Plus className="h-4 w-4" aria-hidden="true" /> Add guarantee
        </button>
      </section>

      <section className={cardClass} aria-labelledby="support-faqs">
        <h3 id="support-faqs" className="text-sm font-bold text-fg-strong">
          {orElse(support.faqsTitle, 'FAQs')}
        </h3>
        <p className="text-xs text-fg-muted">
          {String(support.faqs.length)} of {String(L.faqs)} used. Both question and answer are required; incomplete rows are discarded on save.
        </p>
        <ul className="space-y-3">
          {support.faqs.map((faq, index) => (
            <li
              key={faq.id}
              className="space-y-3 rounded-lg border border-line bg-surface p-3 sm:p-4"
            >
              <Field label={`Question ${index + 1}`} value={faq.question} max={L.question}>
                {(p) => (
                  <input
                    {...p}
                    className={fieldClass}
                    value={faq.question}
                    onChange={(e) =>
                      patch({
                        faqs: support.faqs.map((x) =>
                          x.id === faq.id ? { ...x, question: e.target.value } : x,
                        ),
                      })
                    }
                  />
                )}
              </Field>
              <Field label={`Answer ${index + 1}`} value={faq.answer} max={L.answer}>
                {(p) => (
                  <textarea
                    {...p}
                    rows={4}
                    className={growClass}
                    value={faq.answer}
                    onChange={(e) =>
                      patch({
                        faqs: support.faqs.map((x) =>
                          x.id === faq.id ? { ...x, answer: e.target.value } : x,
                        ),
                      })
                    }
                  />
                )}
              </Field>
              <RowControls
                index={index}
                count={support.faqs.length}
                noun="FAQ"
                onMove={(to) => patch({ faqs: move(support.faqs, index, to) })}
                onRemove={() => patch({ faqs: support.faqs.filter((x) => x.id !== faq.id) })}
              />
            </li>
          ))}
        </ul>
        <button
          type="button"
          className={addBtnClass}
          disabled={support.faqs.length >= L.faqs}
          onClick={() =>
            patch({ faqs: [...support.faqs, { id: newId(), question: '', answer: '' }] })
          }
        >
          <Plus className="h-4 w-4" aria-hidden="true" /> Add FAQ
        </button>
      </section>

      <LimitsCard limits={L} onChange={(limits) => patch({ limits })} />
    </div>
  );
}

const LIMIT_KEYS = Object.keys(SUPPORT_LIMITS) as (keyof SupportLimits)[];

/** The company's own limits for these texts and lists, within the most the system keeps. */
function LimitsCard({ limits, onChange }: { limits: SupportLimits; onChange: (next: SupportLimits) => void }) {
  const [typed, setTyped] = useState<Partial<Record<keyof SupportLimits, string>>>({});
  const set = (key: keyof SupportLimits, text: string) => {
    setTyped((t) => ({ ...t, [key]: text }));
    const n = Number.parseInt(text, 10);
    if (Number.isInteger(n) && n >= 1) onChange({ ...limits, [key]: Math.min(n, SUPPORT_CEILINGS[key]) });
  };
  return (
    <details className={cardClass}>
      <summary className="cursor-pointer text-sm font-bold text-fg-strong">How long each text may be</summary>
      <div className="mt-4 space-y-4">
        <p className="text-xs text-fg-muted">A text longer than its limit is never cut: saving stops and names it. Change a limit if your wording needs more room.</p>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {LIMIT_KEYS.map((key) => (
            <Field key={key} label={SUPPORT_LIMIT_WORDS[key]} hint={`Up to ${String(SUPPORT_CEILINGS[key])}. Shipped: ${String(SUPPORT_LIMITS[key])}.`}>
              {(p) => (
                <input
                  {...p}
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={SUPPORT_CEILINGS[key]}
                  className={fieldClass}
                  value={typed[key] ?? String(limits[key])}
                  onChange={(e) => set(key, e.target.value)}
                  onBlur={() => setTyped((t) => ({ ...t, [key]: undefined }))}
                />
              )}
            </Field>
          ))}
        </div>
        <button type="button" className={addBtnClass} onClick={() => { setTyped({}); onChange({ ...SUPPORT_LIMITS }); }}>
          <RotateCcw className="h-4 w-4" aria-hidden="true" /> Back to the shipped limits
        </button>
      </div>
    </details>
  );
}
