'use client';

import { useCallback, useEffect, useId, useState } from 'react';
import { assignPostingGroupAction, postingGroupOfAction } from '@/server/domains/finance/posting-group-actions';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { POSTING_GROUP_WORDS, type PostingGroupKindName } from '@/lib/posting-groups';
import type { Choice } from '@/lib/payment-options';
import { Chip, attempt, buttonClass, fieldClass, primaryClass, today } from './ui';

type Loaded = Extract<Awaited<ReturnType<typeof postingGroupOfAction>>, { ok: true }>['data'];

const SOURCE: Record<PostingGroupKindName, string> = { customer: 'pg-customer-groups', vendor: 'pg-vendor-groups', item: 'pg-item-groups', staff: 'pg-staff-groups', bank_account: 'pg-bank-groups', payment_method: 'pg-bank-groups' };

/**
 * The posting group of one customer, vendor, item or staff member, where their own form shows it: the group now, what is planned, and (for someone allowed)
 * a change from a date. Left alone, a person is in the kind's default group. The same field on every form, so the rule is the same everywhere.
 */
export function PostingGroupField({ kind, entityId }: { kind: PostingGroupKindName; entityId: string }) {
  // Read after the form is on the screen: a server function may not be called while a page is first drawn.
  const [loaded, setLoaded] = useState<Awaited<ReturnType<typeof postingGroupOfAction>> | null>(null);
  const reload = useCallback(() => {
    void postingGroupOfAction({ kind, entityId }).then(setLoaded);
  }, [kind, entityId]);
  useEffect(() => {
    let live = true;
    void postingGroupOfAction({ kind, entityId }).then((r) => {
      if (live) setLoaded(r);
    });
    return () => {
      live = false;
    };
  }, [kind, entityId]);
  if (loaded === null) return <p className="text-sm text-fg-muted">Loading the posting group…</p>;
  return <FieldBody kind={kind} entityId={entityId} loaded={loaded} reload={reload} />;
}

function FieldBody({ kind, entityId, loaded, reload }: { kind: PostingGroupKindName; entityId: string; loaded: Awaited<ReturnType<typeof postingGroupOfAction>>; reload: () => void }) {
  const uid = useId();
  const words = POSTING_GROUP_WORDS[kind];
  const [problem, setProblem] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [group, setGroup] = useState<Choice | null>(null);
  const [from, setFrom] = useState(today());
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);

  // Someone who may not see posting groups sees nothing here, rather than a refusal on a form that is about something else.
  if (!loaded.ok) return null;
  const data: Loaded = loaded.data;

  const save = async () => {
    setBusy(true);
    setSaved(null);
    const r = await attempt(assignPostingGroupAction({ kind, entityId, groupKey: group?.id ?? null, effectiveFrom: from }));
    setBusy(false);
    if (!r.ok) { setProblem(r.error); return; }
    setProblem(null);
    setOpen(false);
    setGroup(null);
    setSaved(r.data.appliedNow ? 'Changed.' : `Planned for ${from}.`);
    reload();
  };

  const planned = data.recent.filter((r) => !r.applied);
  return (
    <div className="space-y-2" data-testid="posting-group-field">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm text-fg-muted">{words.groupOf}</span>
        <span className="font-semibold text-fg-strong" data-testid="posting-group-name">{data.current?.name ?? 'The default group'}</span>
        {data.current?.isDefault === true ? <Chip tone="gray">Default</Chip> : null}
        {data.canAssign && !open ? <button type="button" className={buttonClass} onClick={() => { setOpen(true); setSaved(null); }}>Change</button> : null}
      </div>
      {planned.length === 0 ? null : (
        <ul className="space-y-1 text-sm text-fg-muted" aria-label="Planned changes">
          {planned.map((r) => <li key={r.id}>From {r.effectiveFrom}: {r.groupName}{r.waiting === null ? '' : `. Waiting: ${r.waiting}`}</li>)}
        </ul>
      )}
      {saved === null ? null : <p className="text-sm text-fg-muted" role="status">{saved}</p>}
      {open ? (
        <form className="space-y-3 rounded-lg border border-line bg-surface-sunken p-3" onSubmit={(e) => { e.preventDefault(); void save(); }} aria-label={`Change the ${words.one}'s posting group`}>
          <ChoicePicker label="New group" source={SOURCE[kind]} choice={group} onChoice={setGroup} placeholder="The default group" />
          <label className="block text-xs font-medium text-fg-muted" htmlFor={`${uid}-from`}>From
            <input id={`${uid}-from`} type="date" min={today()} className={`${fieldClass} mt-1`} value={from} onChange={(e) => setFrom(e.target.value)} />
          </label>
          <p className="text-xs text-fg-muted">What was posted before keeps the accounts it was posted to. The change starts on this date.</p>
          {problem === null ? null : <p role="alert" className="text-sm text-red-700">{problem}</p>}
          <div className="flex flex-wrap gap-2">
            <button type="submit" className={primaryClass} disabled={busy || from === ''}>{busy ? 'Saving…' : 'Save'}</button>
            <button type="button" className={buttonClass} onClick={() => { setOpen(false); setProblem(null); }} disabled={busy}>Cancel</button>
          </div>
        </form>
      ) : null}
    </div>
  );
}
