'use client';

import { Suspense, use, useId, useState } from 'react';
import { assignPostingGroupAction, createStaffGroupAction, postingGroupsOverviewAction } from '@/server/domains/finance/posting-group-actions';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { POSTING_GROUP_KINDS, POSTING_GROUP_WORDS, type PostingGroupKindName } from '@/lib/posting-groups';
import { BankGroupsPanel } from './BankGroupsPanel';
import type { Choice } from '@/lib/payment-options';
import { Chip, LoadFailed, Message, PageHeader, attempt, buttonClass, cardClass, fieldClass, primaryClass, today, type Notice } from './ui';

type Overview = Extract<Awaited<ReturnType<typeof postingGroupsOverviewAction>>, { ok: true }>['data'];

const ENTITY_SOURCE: Record<PostingGroupKindName, string> = { customer: 'pg-customers', vendor: 'pg-vendors', item: 'pg-items', staff: 'pg-staff', bank_account: 'pg-bank-accounts', payment_method: 'pg-payment-methods' };
const GROUP_SOURCE: Record<PostingGroupKindName, string> = { customer: 'pg-customer-groups', vendor: 'pg-vendor-groups', item: 'pg-item-groups', staff: 'pg-staff-groups', bank_account: 'pg-bank-groups', payment_method: 'pg-bank-groups' };
const SETUP: Record<PostingGroupKindName, { href: string; words: string } | null> = {
  customer: { href: '/admin/finance/posting-setup', words: 'Set the accounts of customer groups under Posting setup.' },
  vendor: null,
  item: { href: '/admin/finance/posting-setup', words: 'Set the accounts of item groups under Posting setup.' },
  staff: null,
  bank_account: null,
  payment_method: null,
};

export function PostingGroupsClient({ viewPromise }: { viewPromise: ReturnType<typeof postingGroupsOverviewAction> }) {
  const [kind, setKind] = useState<PostingGroupKindName>('customer');
  const [promises, setPromises] = useState<Partial<Record<PostingGroupKindName, ReturnType<typeof postingGroupsOverviewAction>>>>({ customer: viewPromise });
  const open = (k: PostingGroupKindName) => {
    setKind(k);
    // The read starts here, in the click, never inside the state update (which React runs while drawing).
    if (promises[k] === undefined) {
      const asked = postingGroupsOverviewAction(k);
      setPromises((p) => ({ ...p, [k]: p[k] ?? asked }));
    }
  };
  const reload = (k: PostingGroupKindName) => setPromises((p) => ({ ...p, [k]: postingGroupsOverviewAction(k) }));
  const current = promises[kind];
  return (
    <div className="w-full space-y-6">
      <PageHeader title="Posting groups" intro="A posting group decides which ledger accounts a customer, vendor, item, staff member, bank account or payment method posts to. Anyone not given a group is in the default one." />
      <div role="tablist" aria-label="What the group is for" className="flex flex-wrap gap-2">
        {POSTING_GROUP_KINDS.map((k) => (
          <button key={k} type="button" role="tab" id={`tab-${k}`} aria-selected={kind === k} aria-controls="pg-panel" className={kind === k ? primaryClass : buttonClass} onClick={() => open(k)}>{POSTING_GROUP_WORDS[k].tab}</button>
        ))}
      </div>
      <div role="tabpanel" id="pg-panel" aria-labelledby={`tab-${kind}`}>
        <Suspense fallback={<p className="text-sm text-fg-muted">Loading…</p>}>
          {current === undefined ? null : <Loaded key={kind} kind={kind} promise={current} reload={() => reload(kind)} />}
        </Suspense>
      </div>
    </div>
  );
}

function Loaded({ kind, promise, reload }: { kind: PostingGroupKindName; promise: ReturnType<typeof postingGroupsOverviewAction>; reload: () => void }) {
  const res = use(promise);
  return res.ok ? <KindPanel kind={kind} view={res.data} reload={reload} /> : <LoadFailed error={res.error} />;
}

function KindPanel({ kind, view, reload }: { kind: PostingGroupKindName; view: Overview; reload: () => void }) {
  const uid = useId();
  const words = POSTING_GROUP_WORDS[kind];
  const setup = SETUP[kind];
  const [notice, setNotice] = useState<Notice>(null);
  const [who, setWho] = useState<Choice | null>(null);
  const [group, setGroup] = useState<Choice | null>(null);
  const [from, setFrom] = useState(today());
  const [busy, setBusy] = useState(false);

  const assign = async () => {
    if (who === null) return;
    setBusy(true);
    const r = await attempt(assignPostingGroupAction({ kind, entityId: who.id, groupKey: group?.id ?? null, effectiveFrom: from }));
    setBusy(false);
    if (!r.ok) { setNotice({ kind: 'error', text: r.error }); return; }
    setNotice({ kind: 'ok', text: r.data.appliedNow ? `${who.label} is now in ${group?.label ?? 'the default group'}.` : `${who.label} will be in ${group?.label ?? 'the default group'} from ${from}.` });
    setWho(null);
    setGroup(null);
    reload();
  };

  return (
    <div className="space-y-6">
      <Message notice={notice} />
      {kind === 'bank_account' || kind === 'payment_method' ? <BankGroupsPanel onDone={(text) => { setNotice({ kind: 'ok', text }); reload(); }} /> : (
      <section className={`${cardClass} space-y-3`} aria-label={`${words.tab} groups`}>
        <h2 className="text-base font-bold text-fg-strong">Groups</h2>
        <p className="text-sm text-fg-muted">A group sets {words.maps}.</p>
        {view.groups.length === 0 ? <p className="text-sm text-fg-muted">There are no groups yet.</p> : (
          <ul className="space-y-2">
            {view.groups.map((g) => (
              <li key={g.key} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line p-3 text-sm" data-testid="pg-group">
                <span className="min-w-0"><span className="font-semibold text-fg-strong">{g.name}</span> <span className="text-fg-muted">{g.code}</span></span>
                <span className="flex items-center gap-2">{g.isDefault ? <Chip tone="gray">Default</Chip> : null}<span className="text-fg-muted">{g.members === 1 ? '1 chosen' : `${String(g.members)} chosen`}</span></span>
              </li>
            ))}
          </ul>
        )}
        {setup === null ? null : <p className="text-sm"><a className="font-semibold text-indigo-700 underline" href={setup.href}>{setup.words}</a></p>}
        {kind === 'staff' && view.canAssign ? <NewStaffGroup reload={reload} setNotice={setNotice} /> : null}
      </section>
      )}

      {view.canAssign ? (
        <section className={`${cardClass} space-y-3`} aria-label="Put in a group">
          <h2 className="text-base font-bold text-fg-strong">Put a {words.one} in a group</h2>
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void assign(); }}>
            <ChoicePicker label={words.tab.slice(0, -1) === 'Staff' ? 'Staff member' : words.one.charAt(0).toUpperCase() + words.one.slice(1)} source={ENTITY_SOURCE[kind]} choice={who} onChoice={setWho} clearable={false} required placeholder="Search…" />
            <ChoicePicker label="Group" source={GROUP_SOURCE[kind]} choice={group} onChoice={setGroup} placeholder="The default group" />
            <label className="block text-xs font-medium text-fg-muted" htmlFor={`${uid}-from`}>From
              <input id={`${uid}-from`} type="date" min={today()} className={`${fieldClass} mt-1`} value={from} onChange={(e) => setFrom(e.target.value)} />
            </label>
            <p className="text-xs text-fg-muted">{kind === 'bank_account' || kind === 'payment_method' ? 'What was posted before keeps the accounts it was posted to.' : 'What was posted before keeps the accounts it was posted to. Money open under the old group must be settled first.'}</p>
            <button type="submit" className={primaryClass} disabled={busy || who === null || from === ''}>{busy ? 'Saving…' : 'Save'}</button>
          </form>
        </section>
      ) : null}

      <section className={`${cardClass} space-y-3`} aria-label="Changes">
        <h2 className="text-base font-bold text-fg-strong">Changes</h2>
        {view.recent.length === 0 ? <p className="text-sm text-fg-muted">No change has been made yet.</p> : (
          <ul className="space-y-2">
            {view.recent.map((r) => (
              <li key={r.id} className="rounded-lg border border-line p-3 text-sm" data-testid="pg-change">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span><span className="font-semibold text-fg-strong">{r.entityName}</span> to {r.groupName}</span>
                  <Chip tone={r.applied ? 'green' : 'amber'}>{r.applied ? `From ${r.effectiveFrom}` : `Planned for ${r.effectiveFrom}`}</Chip>
                </div>
                {r.waiting === null ? null : <p className="text-fg-muted">Waiting: {r.waiting}</p>}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function NewStaffGroup({ reload, setNotice }: { reload: () => void; setNotice: (n: Notice) => void }) {
  const uid = useId();
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [account, setAccount] = useState<Choice | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    const r = await attempt(createStaffGroupAction({ code, name, debtorsAccountId: account?.id ?? null }));
    setBusy(false);
    if (!r.ok) { setNotice({ kind: 'error', text: r.error }); return; }
    setNotice({ kind: 'ok', text: `${r.data.name} was added.` });
    setOpen(false);
    setCode('');
    setName('');
    setAccount(null);
    reload();
  };
  if (!open) return <button type="button" className={buttonClass} onClick={() => setOpen(true)}>Add a staff group</button>;
  return (
    <form className="space-y-3 rounded-lg border border-line bg-surface-sunken p-3" onSubmit={(e) => { e.preventDefault(); void save(); }} aria-label="Add a staff group">
      <label className="block text-xs font-medium text-fg-muted" htmlFor={`${uid}-code`}>Code
        <input id={`${uid}-code`} className={`${fieldClass} mt-1 uppercase`} value={code} maxLength={20} onChange={(e) => setCode(e.target.value)} />
      </label>
      <label className="block text-xs font-medium text-fg-muted" htmlFor={`${uid}-name`}>Name
        <input id={`${uid}-name`} className={`${fieldClass} mt-1`} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
      </label>
      <ChoicePicker label="Control account (optional)" source="gl-accounts" choice={account} onChoice={setAccount} placeholder="The standard staff debtors account" />
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={primaryClass} disabled={busy || code.trim() === '' || name.trim() === ''}>{busy ? 'Saving…' : 'Add the group'}</button>
        <button type="button" className={buttonClass} onClick={() => setOpen(false)} disabled={busy}>Cancel</button>
      </div>
    </form>
  );
}
