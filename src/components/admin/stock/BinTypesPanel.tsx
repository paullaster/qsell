'use client';

import { Suspense, use, useEffect, useId, useState } from 'react';
import {
  binTypesAction,
  createBinTypeAction,
  setBinTypeActiveAction,
  type BinTypeView,
} from '@/server/domains/stock/bin-actions';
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
import { BIN_ROLE_DEFAULTS, BIN_ROLE_WORDS, isBinRole, type BinRole } from '@/lib/bins';
import type { Choice } from '@/lib/payment-options';

const FLAGS = [
  ['countsAsAvailable', 'Stock here can be sold'],
  ['allowsReceipt', 'Goods can be received here'],
  ['allowsPutaway', 'Stock can be put away here'],
  ['allowsPick', 'Orders can be picked from here'],
  ['allowsDispatch', 'Goods wait here for dispatch'],
  ['allowsCount', 'Can be counted'],
] as const;
type Flag = (typeof FLAGS)[number][0];

const allowed = (t: BinTypeView): string[] =>
  FLAGS.filter(([key]) => t[key]).map(([, words]) => words);

/** What each kind of bin is for and what may be done in it. Ten come with the system; a company may add its own. */
export function BinTypesPanel({ may }: { may: boolean }) {
  // Read after the panel is on the screen: a server function may not be called while a page is first drawn.
  const [request, setRequest] = useState<ReturnType<typeof binTypesAction> | null>(null);
  useEffect(() => {
    const t = window.setTimeout(() => setRequest(binTypesAction()), 0);
    return () => window.clearTimeout(t);
  }, []);
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const reload = () => setRequest(binTypesAction());

  return (
    <div className="space-y-4">
      <Message notice={notice} />
      {may && !adding ? (
        <div>
          <button
            type="button"
            className={primaryClass}
            onClick={() => {
              setNotice(null);
              setAdding(true);
            }}
          >
            New bin type
          </button>
        </div>
      ) : null}
      {may && adding ? (
        <section className={`${cardClass} space-y-3`} aria-label="New bin type">
          <h3 className="text-sm font-bold text-fg-strong">New bin type</h3>
          <BinTypeForm
            onCancel={() => setAdding(false)}
            onSaved={(code) => {
              setAdding(false);
              setNotice({ kind: 'ok', text: `${code} added.` });
              reload();
            }}
          />
        </section>
      ) : null}
      <Suspense
        fallback={
          <p className="text-sm text-fg-muted" aria-busy="true">
            Loading…
          </p>
        }
      >
        {request === null ? null : <TypesList request={request} may={may} onNotice={setNotice} onChanged={reload} />}
      </Suspense>
    </div>
  );
}

function TypesList({
  request,
  may,
  onNotice,
  onChanged,
}: {
  request: ReturnType<typeof binTypesAction>;
  may: boolean;
  onNotice: (n: Notice) => void;
  onChanged: () => void;
}) {
  const result = use(request);
  const [busy, setBusy] = useState(false);
  if (!result.ok) return <LoadFailed error={result.error} />;

  const toggle = async (t: BinTypeView) => {
    setBusy(true);
    onNotice(null);
    const res = await attempt(setBinTypeActiveAction(t.id, !t.isActive));
    setBusy(false);
    if (res.ok) {
      onNotice({
        kind: 'ok',
        text: t.isActive ? `${t.name} stopped.` : `${t.name} is in use again.`,
      });
      onChanged();
    } else onNotice({ kind: 'error', text: res.error });
  };

  return (
    <ul className="space-y-2" aria-label="Bin types">
      {result.data.types.map((t) => (
        <li
          key={t.id}
          className={`rounded-xl border border-line bg-surface-raised p-3 sm:p-4 ${t.isActive ? '' : 'opacity-70'}`}
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm font-bold break-words text-fg-strong">
                {t.name}{' '}
                <span className="font-mono text-[11px] font-normal text-fg-muted">{t.code}</span>
              </p>
              <p className="mt-1.5 flex flex-wrap gap-1.5">
                {t.isSystem ? <Chip tone="sky">Comes with the system</Chip> : null}
                {t.isActive ? null : <Chip tone="amber">Stopped</Chip>}
                {allowed(t).map((w) => (
                  <Chip key={w} tone={w === 'Stock here can be sold' ? 'green' : 'gray'}>
                    {w}
                  </Chip>
                ))}
              </p>
            </div>
            {may && !t.isSystem ? (
              <button
                type="button"
                className={buttonClass}
                disabled={busy}
                onClick={() => void toggle(t)}
                aria-label={`${t.isActive ? 'Stop' : 'Restart'} ${t.name}`}
              >
                {t.isActive ? 'Stop' : 'Restart'}
              </button>
            ) : null}
          </div>
        </li>
      ))}
    </ul>
  );
}

function BinTypeForm({
  onCancel,
  onSaved,
}: {
  onCancel: () => void;
  onSaved: (code: string) => void;
}) {
  const uid = useId();
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [role, setRole] = useState<Choice | null>({ id: 'storage', label: BIN_ROLE_WORDS.storage });
  const [flags, setFlags] = useState<Record<Flag, boolean>>(() => flagsOf('storage'));
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);

  const submit = async () => {
    setBusy(true);
    setNotice(null);
    const res = await attempt(createBinTypeAction({ code, name, role: role?.id, ...flags }));
    setBusy(false);
    if (res.ok) onSaved(code.trim().toUpperCase());
    else setNotice({ kind: 'error', text: res.error });
  };

  return (
    <form
      className="space-y-3"
      aria-label="New bin type"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <Message notice={notice} />
      <div className="grid gap-3 sm:grid-cols-3">
        <Field id={`${uid}-code`} label="Code" hint="Capital letters, digits or underscores.">
          <input
            id={`${uid}-code`}
            value={code}
            onChange={(e) => setCode(e.target.value)}
            className={fieldClass}
            maxLength={20}
            autoComplete="off"
            autoFocus
          />
        </Field>
        <Field id={`${uid}-name`} label="Name">
          <input
            id={`${uid}-name`}
            value={name}
            onChange={(e) => setName(e.target.value)}
            className={fieldClass}
            maxLength={60}
            autoComplete="off"
          />
        </Field>
        <ChoicePicker
          label="Works like"
          source="stock-bin-roles"
          choice={role}
          onChoice={(c) => {
            setRole(c);
            if (c !== null && isBinRole(c.id)) setFlags(flagsOf(c.id));
          }}
          required
        />
      </div>
      <fieldset className="space-y-1">
        <legend className="text-xs font-semibold text-fg">What may be done in it</legend>
        <div className="grid gap-x-4 sm:grid-cols-2">
          {FLAGS.map(([key, words]) => (
            <label key={key} className="flex min-h-10 items-center gap-2 text-sm text-fg">
              <input
                type="checkbox"
                checked={flags[key]}
                onChange={(e) => setFlags((all) => ({ ...all, [key]: e.target.checked }))}
              />
              {words}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={primaryClass} disabled={busy}>
          {busy ? 'Saving…' : 'Add bin type'}
        </button>
        <button type="button" className={buttonClass} onClick={onCancel} disabled={busy}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function flagsOf(role: BinRole): Record<Flag, boolean> {
  const d = BIN_ROLE_DEFAULTS[role];
  return {
    countsAsAvailable: d.countsAsAvailable,
    allowsReceipt: d.allowsReceipt,
    allowsPutaway: d.allowsPutaway,
    allowsPick: d.allowsPick,
    allowsDispatch: d.allowsDispatch,
    allowsCount: d.allowsCount,
  };
}
