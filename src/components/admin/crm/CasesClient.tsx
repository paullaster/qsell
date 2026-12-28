'use client';

import Link from 'next/link';
import { use, useEffect, useId, useMemo, useState } from 'react';
import { Plus } from 'lucide-react';
import { addCaseNoteAction, assignCasesAction, caseDetailAction, caseListAction, caseTotalsAction, changeCaseStatusAction, createCaseAction, linkCaseDocumentAction, transferCaseAction, updateCaseAction } from '@/server/domains/crm/case-actions';
import type { CaseDetail, CaseRow, CaseTotals } from '@/server/domains/crm/cases';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { Modal } from '@/components/ui/Modal';
import { usePagedList } from '@/components/ui/usePagedList';
import { Chip, Field, LoadFailed, Message, PageHeader, attempt, buttonClass, cardClass, fieldClass, primaryClass, type Notice } from '@/components/ui/screen-kit';
import { DataList, type Column } from '@/components/ui/data-list/DataList';
import { BulkBar, FigureTiles, FilterPanel, QuickViews } from '@/components/ui/data-list/ListParts';
import { useDate } from '@/components/business-time';
import { CASE_CHANNELS, CASE_MOVES, CASE_SORTS, CASE_STATUSES, EMPTY_CASE_FILTER, NOTE_DIRECTIONS, caseFiltersInUse, type CaseFilter, type CaseSort, type CaseStatus } from '@/lib/crm-cases';
import { suggestArticlesAction, noteArticleOnCaseAction } from '@/server/domains/crm/knowledge-actions';
import type { Suggestion } from '@/server/domains/crm/knowledge';
import { ActivityDialog } from './ActivityDialog';
import type { Choice } from '@/lib/payment-options';

type First = Extract<Awaited<ReturnType<typeof caseListAction>>, { ok: true }>;

export function CasesClient({ firstPage }: { firstPage: ReturnType<typeof caseListAction> }) {
  const first = use(firstPage);
  if (!first.ok) return <LoadFailed error={first.error} />;
  return <Cases first={first} />;
}

const whole = (n: number): string => n.toLocaleString('en-KE', { maximumFractionDigits: 0 });
const VIEWS: { id: string; label: string; set: Partial<CaseFilter> }[] = [
  { id: 'live', label: 'Being worked', set: {} },
  { id: 'mine', label: 'Mine', set: { owner: 'me' } },
  { id: 'free', label: 'Nobody has taken', set: { owner: 'none' } },
  { id: 'waiting', label: 'Waiting for the customer', set: { status: 'waiting_customer' } },
  { id: 'warned', label: 'Time nearly used', set: { sla: 'warned' } },
  { id: 'breached', label: 'Time is up', set: { sla: 'breached' } },
  { id: 'resolved', label: 'Resolved', set: { status: 'resolved' } },
  { id: 'all', label: 'Everything', set: { status: '' } },
];
const LOOK_WORDS = { met: 'On time', met_late: 'Met late', breached: 'Time is up', warned: 'Nearly up', paused: 'Stopped', ok: 'Running' } as const;
const LOOK_TONE = { met: 'green', met_late: 'amber', breached: 'red', warned: 'amber', paused: 'gray', ok: 'sky' } as const;

/** The clocks of a case as small marks: only what needs a look is loud. */
function ClockChips({ clocks }: { clocks: CaseRow['sla'] }) {
  if (clocks.length === 0) return null;
  return (
    <span className="flex flex-wrap gap-1">
      {clocks.map((c) => (
        <Chip key={c.kind} tone={LOOK_TONE[c.look]}>
          {c.kind === 'first_response' ? 'Reply' : 'Fix'}: {LOOK_WORDS[c.look]}
        </Chip>
      ))}
    </span>
  );
}

const STATUS_TONE: Record<CaseStatus, 'green' | 'amber' | 'red' | 'sky' | 'gray'> = { new: 'sky', open: 'sky', waiting_customer: 'amber', waiting_internal: 'amber', on_hold: 'gray', resolved: 'green', closed: 'gray' };

const statusWords = (s: CaseFilter['status']): string => {
  if (s === '') return 'Everything';
  return s === 'live' ? 'Still being worked' : CASE_STATUSES[s];
};

function Cases({ first }: { first: First }) {
  const [filter, setFilter] = useState<CaseFilter>(EMPTY_CASE_FILTER);
  const [picked, setPicked] = useState<Record<string, Choice | null>>({});
  const [totals, setTotals] = useState<CaseTotals | null>(null);
  const [stamp, setStamp] = useState(0);
  const [notice, setNotice] = useState<Notice>(null);
  const [editing, setEditing] = useState<CaseRow | 'new' | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const can = first.data.can;
  const query = filter.query.trim();
  const patch = (p: Partial<CaseFilter>) => setFilter((f) => ({ ...f, ...p }));

  const list = usePagedList<CaseRow, CaseFilter>({
    load: async (f, cursor) => {
      const res = await caseListAction({ ...f, cursor });
      return res.ok ? { ok: true as const, data: { rows: res.data.rows, nextCursor: res.data.nextCursor } } : res;
    },
    filters: { ...filter, query },
    initialPage: { ok: true, data: { rows: first.data.rows, nextCursor: first.data.nextCursor } },
  });
  const signature = JSON.stringify({ ...filter, sort: 'newest', query });
  useEffect(() => {
    let current = true;
    const wait = setTimeout(() => {
      void caseTotalsAction(JSON.parse(signature)).then((r) => {
        if (current && r.ok) setTotals(r.data);
      });
    }, 250);
    return () => {
      current = false;
      clearTimeout(wait);
    };
  }, [signature, stamp]);

  const changed = (text: string) => {
    setNotice({ kind: 'ok', text });
    // A case being worked on stays in view when it is resolved or closed, so the person sees what came of it.
    if (open !== null && filter.status === 'live') patch({ status: '' });
    list.reload();
    setStamp((n) => n + 1);
  };
  const shown = new Set(list.rows.filter((r) => r.status !== 'resolved' && r.status !== 'closed').map((r) => r.id));
  const live = new Set([...ticked].filter((id) => shown.has(id)));
  const toggle = (id: string) => setTicked((t) => { const n = new Set(t); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const allTicked = shown.size > 0 && [...shown].every((id) => live.has(id));
  const inUse = caseFiltersInUse(filter);
  const activeView = useMemo(() => VIEWS.find((v) => Object.entries({ ...EMPTY_CASE_FILTER, ...v.set }).every(([k, val]) => filter[k as keyof CaseFilter] === val) && filter.query === '' && filter.typeId === '' && filter.priorityId === '' && filter.queueId === '' && filter.customerId === '')?.id ?? '', [filter]);
  const applyView = (id: string) => {
    const v = VIEWS.find((x) => x.id === id);
    if (v === undefined) return;
    setFilter({ ...EMPTY_CASE_FILTER, sort: filter.sort, query: filter.query, ...v.set });
    setPicked((x) => ({ sort: x.sort ?? null }));
  };
  const clear = () => {
    setFilter({ ...EMPTY_CASE_FILTER, sort: filter.sort });
    setPicked((x) => ({ sort: x.sort ?? null }));
  };
  const take = async (take: boolean) => {
    const r = await attempt(assignCasesAction({ ids: [...live], take }));
    if (r.ok) {
      setTicked(new Set());
      changed(take ? 'The cases are yours now.' : 'The cases are free for anyone to take.');
    } else setNotice({ kind: 'error', text: r.error });
  };

  const columns: Column<CaseRow>[] = [
    {
      id: 'case',
      header: 'Case',
      card: 'title',
      sort: { asc: 'number' },
      cell: (r) => (
        <>
          <button type="button" className="block text-left font-semibold text-fg-strong underline-offset-2 hover:underline" onClick={() => setOpen(r.id)}>{r.subject}</button>
          <span className="block font-mono text-xs font-normal text-fg-muted">{r.number} · {r.customerName}</span>
        </>
      ),
    },
    { id: 'type', header: 'About', width: 'w-[12%]', cell: (r) => r.typeName },
    { id: 'priority', header: 'Priority', width: 'w-[9%]', cell: (r) => <Chip tone={r.priorityRank >= 3 ? 'red' : 'gray'}>{r.priorityName}</Chip> },
    {
      id: 'status',
      header: 'State',
      width: 'w-[16%]',
      card: 'status',
      cell: (r) => (
        <span className="flex flex-wrap items-center gap-1.5">
          <Chip tone={STATUS_TONE[r.status]}>{CASE_STATUSES[r.status]}</Chip>
          {r.reopenedCount > 0 ? <span className="text-xs font-normal text-fg-muted">opened again {r.reopenedCount}×</span> : null}
        </span>
      ),
    },
    { id: 'sla', header: 'Service time', width: 'w-[12%]', cell: (r) => <ClockChips clocks={r.sla} /> },
    { id: 'queue', header: 'Queue', width: 'w-[10%]', cell: (r) => r.queueName },
    { id: 'owner', header: 'Owner', width: 'w-[10%]', cell: (r) => r.ownerName ?? '' },
    { id: 'when', header: 'Opened', width: 'w-[9%]', align: 'right', cell: (r) => <WhenCell iso={r.createdAt} /> },
  ];

  return (
    <div className="w-full space-y-5">
      <PageHeader title="Cases" intro="What customers have raised with us, and where each one stands." actions={can.create ? <button type="button" className={primaryClass} onClick={() => setEditing('new')}><Plus className="mr-1 inline h-4 w-4" aria-hidden /> Open a case</button> : null} />
      <Message notice={notice} />
      <FigureTiles
        label="Figures for this list"
        tiles={[
          { key: 'count', title: 'Cases', body: <span className="text-2xl font-bold tabular-nums">{totals === null ? '' : whole(totals.count)}</span> },
          { key: 'free', title: 'Nobody has taken', pressLabel: 'Show the cases nobody has taken', onPress: () => applyView('free'), ...(totals !== null && totals.unowned > 0 ? { tone: 'attention' as const } : {}), body: <span className="text-2xl font-bold tabular-nums">{totals === null ? '' : whole(totals.unowned)}</span> },
          { key: 'waiting', title: 'Waiting for the customer', pressLabel: 'Show the cases waiting for the customer', onPress: () => applyView('waiting'), body: <span className="text-2xl font-bold tabular-nums">{totals === null ? '' : whole(totals.waitingCustomer)}</span> },
          { key: 'resolved', title: 'Resolved, not closed', pressLabel: 'Show the resolved cases', onPress: () => applyView('resolved'), body: <span className="text-2xl font-bold tabular-nums">{totals === null ? '' : whole(totals.resolved)}</span> },
        ]}
      />
      <QuickViews views={VIEWS} active={activeView} onPick={applyView} />
      <FilterPanel
        search={filter.query}
        onSearch={(q) => patch({ query: q })}
        searchPlaceholder="Case number, subject or customer"
        inUse={inUse}
        onClear={clear}
        main={
          <>
            <ChoicePicker label="State" source="crm-case-statuses" choice={{ id: filter.status === '' ? 'all' : filter.status, label: statusWords(filter.status) }} onChoice={(c) => patch({ status: c === null ? '' : (c.id as CaseFilter['status']) })} placeholder="Everything" clearable />
            <ChoicePicker label="About" source="crm-case-types" choice={picked.typeId ?? null} onChoice={(c) => { setPicked((x) => ({ ...x, typeId: c })); patch({ typeId: c?.id ?? '' }); }} placeholder="Anything" clearable />
            <ChoicePicker label="Queue" source="crm-queues" choice={picked.queueId ?? null} onChoice={(c) => { setPicked((x) => ({ ...x, queueId: c })); patch({ queueId: c?.id ?? '' }); }} placeholder="Any queue" clearable />
            <ChoicePicker label="Sort" source="crm-case-sorts" choice={{ id: filter.sort, label: CASE_SORTS[filter.sort] }} onChoice={(c) => patch({ sort: (c?.id ?? 'newest') as CaseSort })} clearable={false} />
          </>
        }
        more={
          <>
            <ChoicePicker label="Priority" source="crm-priorities" choice={picked.priorityId ?? null} onChoice={(c) => { setPicked((x) => ({ ...x, priorityId: c })); patch({ priorityId: c?.id ?? '' }); }} placeholder="Any priority" clearable />
            <ChoicePicker label="Customer" source="trade-customers" choice={picked.customerId ?? null} onChoice={(c) => { setPicked((x) => ({ ...x, customerId: c })); patch({ customerId: c?.id ?? '' }); }} placeholder="Any customer" clearable />
            <ChoicePicker label="Owner" source="crm-case-owners" choice={picked.owner ?? (filter.owner === '' ? null : { id: filter.owner, label: filter.owner === 'me' ? 'Mine' : 'Nobody has taken it' })} onChoice={(c) => { setPicked((x) => ({ ...x, owner: c })); patch({ owner: (c?.id ?? '') as CaseFilter['owner'] }); }} placeholder="Anyone" clearable />
          </>
        }
      />
      {list.phase === 'error' ? <p role="alert" className="text-sm text-red-700">{list.error} <button type="button" className={buttonClass} onClick={list.retry}>Try again</button></p> : null}
      <BulkBar count={live.size} noun="case" error={null} result={null} onClear={() => setTicked(new Set())}>
        {can.update ? (
          <>
            <button type="button" className={buttonClass} onClick={() => void take(true)}>Take them</button>
            <button type="button" className={buttonClass} onClick={() => void take(false)}>Leave with nobody</button>
          </>
        ) : null}
      </BulkBar>
      <DataList
        label="Cases"
        rows={list.rows}
        rowKey={(r) => r.id}
        rowTestId="case-row"
        columns={columns}
        selection={can.update ? { ids: live, onToggle: toggle, onToggleAll: () => setTicked(allTicked ? new Set() : new Set(shown)) } : undefined}
        selectLabel={(r) => `Select ${r.number}`}
        sort={filter.sort}
        onSort={(key) => patch({ sort: key as CaseSort })}
        loading={list.phase === 'loading'}
        empty={query === '' && inUse === 0 ? 'No cases being worked. Open one when a customer raises something.' : 'No case matches that.'}
        onMore={list.cursor === null ? undefined : list.loadMore}
        moreBusy={list.phase === 'more'}
        rowTone={(r) => (r.priorityRank >= 3 && r.status !== 'closed' && r.status !== 'resolved' ? 'attention' : undefined)}
      />
      {editing === null ? null : <CaseForm item={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={(t) => { setEditing(null); changed(t); }} />}
      {open === null ? null : <CasePanel row={list.rows.find((r) => r.id === open) ?? null} can={can} onClose={() => setOpen(null)} onChanged={changed} onEdit={(r) => { setOpen(null); setEditing(r); }} />}
    </div>
  );
}

function WhenCell({ iso }: { iso: string }) {
  const date = useDate();
  return <span>{date(iso)}</span>;
}

function CaseForm({ item, onClose, onSaved }: { item: CaseRow | null; onClose: () => void; onSaved: (text: string) => void }) {
  const uid = useId();
  const [customer, setCustomer] = useState<Choice | null>(item === null ? null : { id: item.customerId, label: item.customerName });
  const [contact, setContact] = useState<Choice | null>(null);
  const [subject, setSubject] = useState(item?.subject ?? '');
  const [description, setDescription] = useState(item?.description ?? '');
  const [type, setType] = useState<Choice | null>(item === null ? null : { id: item.typeId, label: item.typeName });
  const [priority, setPriority] = useState<Choice | null>(item === null ? null : { id: item.priorityId, label: item.priorityName });
  const [queue, setQueue] = useState<Choice | null>(null);
  const [channel, setChannel] = useState<Choice | null>({ id: item?.channel ?? 'phone', label: CASE_CHANNELS[item?.channel ?? 'phone'] });
  const [order, setOrder] = useState<Choice | null>(item?.orderId == null ? null : { id: item.orderId, label: item.orderNumber ?? '' });
  const [take, setTake] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setBusy(true);
    setError(null);
    const body = { customerId: customer?.id ?? '', contactId: contact?.id ?? '', subject, description, typeId: type?.id ?? '', priorityId: priority?.id ?? '', queueId: queue?.id ?? '', channel: channel?.id ?? 'phone', orderId: order?.id ?? '', productId: item?.productId ?? '' };
    if (item === null) {
      const made = await attempt(createCaseAction({ ...body, takeIt: take }));
      setBusy(false);
      if (made.ok) onSaved(`The case ${made.data.number} was opened.`);
      else setError(made.error);
      return;
    }
    const r = await attempt(updateCaseAction({ ...body, id: item.id, expectedVersion: item.version }));
    setBusy(false);
    if (r.ok) onSaved(`${item.number} was saved.`);
    else setError(r.error);
  };
  return (
    <Modal title={item === null ? 'Open a case' : `Edit ${item.number}`} onClose={onClose} wide>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        {error === null ? null : <p role="alert" className="text-sm text-red-700">{error}</p>}
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {item === null ? <ChoicePicker label="Customer" source="trade-customers" choice={customer} onChoice={(c) => { setCustomer(c); setContact(null); setOrder(null); }} placeholder="Find the customer" clearable={false} /> : <Field id={`${uid}-cust`} label="Customer"><p id={`${uid}-cust`} className="min-h-10 py-2 text-sm">{item.customerName}</p></Field>}
          {customer === null ? <Field id={`${uid}-ct`} label="Contact"><p id={`${uid}-ct`} className="min-h-10 py-2 text-sm text-fg-muted">Choose the customer first</p></Field> : <ChoicePicker key={`c-${customer.id}`} label="Contact" source="crm-customer-contacts" filters={{ customer: customer.id }} choice={contact} onChoice={setContact} placeholder="Who got in touch" clearable />}
          {customer === null ? <Field id={`${uid}-or`} label="Order"><p id={`${uid}-or`} className="min-h-10 py-2 text-sm text-fg-muted">Choose the customer first</p></Field> : <ChoicePicker key={`o-${customer.id}`} label="Order it is about" source="crm-customer-orders" filters={{ customer: customer.id }} choice={order} onChoice={setOrder} placeholder="Not about an order" clearable />}
          <ChoicePicker label="How they got in touch" source="crm-case-channels" choice={channel} onChoice={setChannel} clearable={false} />
          <ChoicePicker label="About" source="crm-case-types" choice={type} onChoice={setType} placeholder="Choose" clearable={false} />
          <ChoicePicker label="Priority" source="crm-priorities" choice={priority} onChoice={setPriority} placeholder="The usual priority" clearable />
          {item === null ? <ChoicePicker label="Queue" source="crm-queues" choice={queue} onChoice={setQueue} placeholder="The default queue" clearable /> : null}
          <Field id={`${uid}-sub`} label="Subject"><input id={`${uid}-sub`} className={fieldClass} value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={200} autoComplete="off" /></Field>
        </div>
        <Field id={`${uid}-desc`} label="What happened"><textarea id={`${uid}-desc`} className={`${fieldClass} min-h-24`} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={4000} /></Field>
        {item === null ? <label className="flex min-h-10 items-center gap-2 text-sm"><input type="checkbox" checked={take} onChange={(e) => setTake(e.target.checked)} /> I will deal with this one</label> : null}
        <div className="flex flex-wrap gap-2">
          <button type="submit" className={primaryClass} disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
          <button type="button" className={buttonClass} onClick={onClose} disabled={busy}>Cancel</button>
        </div>
      </form>
    </Modal>
  );
}

function CasePanel({ row, can, onClose, onChanged, onEdit }: { row: CaseRow | null; can: First['data']['can']; onClose: () => void; onChanged: (text: string) => void; onEdit: (r: CaseRow) => void }) {
  const uid = useId();
  const date = useDate();
  const [detail, setDetail] = useState<CaseDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [again, setAgain] = useState(0);
  const [direction, setDirection] = useState<Choice>({ id: 'internal', label: NOTE_DIRECTIONS.internal });
  const [noteChannel, setNoteChannel] = useState<Choice | null>(null);
  const [body, setBody] = useState('');
  const [target, setTarget] = useState<Choice | null>(null);
  const [reason, setReason] = useState('');
  const [resolution, setResolution] = useState<Choice | null>(null);
  const [queue, setQueue] = useState<Choice | null>(null);
  const [oldestFirst, setOldestFirst] = useState(false);
  const [busy, setBusy] = useState(false);
  const [following, setFollowing] = useState(false);
  const [suggested, setSuggested] = useState<Suggestion[]>([]);
  const subject = row?.subject ?? '';
  const id = row?.id ?? '';

  useEffect(() => {
    if (id === '') return;
    let current = true;
    void attempt(caseDetailAction(id)).then((r) => {
      if (!current) return;
      if (r.ok) setDetail(r.data);
      else setError(r.error);
    });
    return () => {
      current = false;
    };
  }, [id, again]);

  useEffect(() => {
    if (subject === '') return;
    let current = true;
    void attempt(suggestArticlesAction({ words: subject })).then((r) => {
      if (current && r.ok) setSuggested(r.data);
    });
    return () => {
      current = false;
    };
  }, [subject]);
  if (row === null) return null;
  const moves = CASE_MOVES[row.status];
  const closedOrDone = row.status === 'resolved' || row.status === 'closed';
  const run = async (call: Promise<{ ok: boolean; error?: string }>, done: string, after?: () => void) => {
    setBusy(true);
    setError(null);
    const r = await attempt(call);
    setBusy(false);
    if (r.ok) {
      after?.();
      setAgain((n) => n + 1);
      onChanged(done);
    } else setError('error' in r && r.error !== undefined ? r.error : 'That did not work.');
  };
  const allNotes = detail?.notes ?? [];
  const notes = oldestFirst ? [...allNotes].reverse() : allNotes;
  return (
    <Modal title={`${row.number}: ${row.subject}`} onClose={onClose} extraWide>
      <div className="grid gap-5 lg:grid-cols-[1fr_22rem]">
        <div className="space-y-4">
          {error === null ? null : <p role="alert" className="text-sm text-red-700">{error}</p>}
          <dl className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-2">
            <div><dt className="text-xs font-semibold text-fg-muted">Customer</dt><dd><Link className="underline-offset-2 hover:underline" href={`/admin/customers/${row.customerId}`}>{row.customerName}</Link></dd></div>
            <div><dt className="text-xs font-semibold text-fg-muted">State</dt><dd><Chip tone={STATUS_TONE[row.status]}>{CASE_STATUSES[row.status]}</Chip>{row.holdReason === null ? null : <span className="ml-2 text-fg-muted">{row.holdReason}</span>}</dd></div>
            <div><dt className="text-xs font-semibold text-fg-muted">About</dt><dd>{row.typeName}, {row.priorityName} priority, {CASE_CHANNELS[row.channel].toLowerCase()}</dd></div>
            <div><dt className="text-xs font-semibold text-fg-muted">Queue and owner</dt><dd>{row.queueName}{row.ownerName === null ? '' : `, ${row.ownerName}`}</dd></div>
            {row.orderNumber === null ? null : <div><dt className="text-xs font-semibold text-fg-muted">Order</dt><dd className="font-mono">{row.orderNumber}</dd></div>}
            {row.resolution === null ? null : <div><dt className="text-xs font-semibold text-fg-muted">Resolved as</dt><dd>{row.resolution}{row.resolutionNote === null ? '' : `: ${row.resolutionNote}`}</dd></div>}
          </dl>
          {row.description === null ? null : <p className="whitespace-pre-wrap text-sm">{row.description}</p>}
          {row.sla.length === 0 ? null : (
            <section aria-label="Service times" className="space-y-2">
              <h3 className="text-sm font-bold text-fg-strong">Service times</h3>
              <ul className="grid gap-2 sm:grid-cols-2">
                {row.sla.map((c) => (
                  <li key={c.kind} className="rounded-lg border border-line px-3 py-2 text-sm">
                    <span className="flex flex-wrap items-center gap-2"><strong>{c.words}</strong><Chip tone={LOOK_TONE[c.look]}>{LOOK_WORDS[c.look]}</Chip></span>
                    <span className="block text-xs text-fg-muted tabular-nums">{c.elapsedMinutes} of {c.targetMinutes} working minutes ({c.percent}%)</span>
                    {c.dueAt === null ? null : <span className="block text-xs text-fg-muted">Due {date(c.dueAt)}</span>}
                    {c.restarts > 0 ? <span className="block text-xs text-fg-muted">Started again {c.restarts}×</span> : null}
                    {c.escalationLevel > 0 ? <span className="block text-xs text-fg-muted">Escalated {c.escalationLevel}×</span> : null}
                  </li>
                ))}
              </ul>
            </section>
          )}
          <section aria-label="What was said" className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-fg-strong">What was said</h3>
              <button type="button" className={buttonClass} onClick={() => setOldestFirst((v) => !v)}>{oldestFirst ? 'Newest first' : 'Oldest first'}</button>
            </div>
            {detail === null ? <p className="text-sm text-fg-muted">Loading…</p> : null}
            {detail !== null && notes.length === 0 ? <p className="text-sm text-fg-muted">Nothing written yet.</p> : null}
            {detail !== null && notes.length > 0 ? (
              <ul className="space-y-2">
                {notes.map((n) => (
                  <li key={n.id} className={`rounded-lg border px-3 py-2 text-sm ${n.direction === 'internal' ? 'border-line bg-surface-sunken' : 'border-line'}`}>
                    <span className="flex flex-wrap items-center gap-2 text-xs text-fg-muted"><strong className="text-fg">{NOTE_DIRECTIONS[n.direction]}</strong>{n.channel === null ? null : <span>{CASE_CHANNELS[n.channel as keyof typeof CASE_CHANNELS]}</span>}<span>{n.authorName ?? ''}</span><span>{date(n.createdAt)}</span></span>
                    <span className="mt-1 block whitespace-pre-wrap">{n.body}</span>
                  </li>
                ))}
              </ul>
            ) : null}
          </section>
          {can.update && row.status !== 'closed' ? (
            <form className="space-y-2 rounded-xl border border-line p-3" aria-label="Write on the case" onSubmit={(e) => { e.preventDefault(); void run(addCaseNoteAction({ id, direction: direction.id, channel: noteChannel?.id ?? '', body }), 'It was added to the case.', () => setBody('')); }}>
              <div className="grid gap-2 sm:grid-cols-2">
                <ChoicePicker label="This is" source="crm-note-directions" choice={direction} onChoice={(c) => c !== null && setDirection(c)} clearable={false} />
                {direction.id === 'internal' ? null : <ChoicePicker label="Through" source="crm-case-channels" choice={noteChannel} onChoice={setNoteChannel} placeholder="Not said" clearable />}
              </div>
              <Field id={`${uid}-body`} label="What was said"><textarea id={`${uid}-body`} className={`${fieldClass} min-h-20`} value={body} onChange={(e) => setBody(e.target.value)} maxLength={4000} /></Field>
              <button type="submit" className={primaryClass} disabled={busy}>Add to the case</button>
            </form>
          ) : null}
        </div>
        <aside className="space-y-4" aria-label="Case steps">
          {can.update && row.status !== 'closed' ? <button type="button" className={buttonClass} onClick={() => onEdit(row)}>Edit the details</button> : null}
          <button type="button" className={buttonClass} onClick={() => setFollowing(true)}>Add a follow-up</button>
          {following ? <ActivityDialog activity={null} link={{ caseId: row.id, customerId: row.customerId, customerName: row.customerName, label: `the case ${row.number}` }} wide={false} onClose={() => setFollowing(false)} onSaved={(t) => { setFollowing(false); onChanged(t); }} /> : null}
          {(can.update || can.resolve) && moves.length > 0 ? (
            <form className={`${cardClass} space-y-2`} aria-label="Move the case" onSubmit={(e) => { e.preventDefault(); void run(changeCaseStatusAction({ id, from: row.status, to: target?.id ?? '', reason, resolutionCodeId: resolution?.id ?? '' }), 'The case was moved.', () => { setTarget(null); setReason(''); setResolution(null); }); }}>
              <ChoicePicker label="Move to" source="crm-case-moves" choice={target} onChoice={setTarget} placeholder="Choose the next state" clearable={false} />
              {target !== null && !moves.includes(target.id as CaseStatus) ? <p className="text-xs text-red-700">A case that is {CASE_STATUSES[row.status].toLowerCase()} can move to: {moves.map((m) => CASE_STATUSES[m].toLowerCase()).join(', ')}.</p> : null}
              {target?.id === 'on_hold' ? <Field id={`${uid}-why`} label="Why on hold"><input id={`${uid}-why`} className={fieldClass} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} autoComplete="off" /></Field> : null}
              {target?.id === 'resolved' ? <ChoicePicker label="How it was resolved" source="crm-resolutions" choice={resolution} onChoice={setResolution} placeholder="Choose" clearable={false} /> : null}
              <button type="submit" className={primaryClass} disabled={busy || target === null}>Move</button>
            </form>
          ) : null}
          {can.update && !closedOrDone ? (
            <form className={`${cardClass} space-y-2`} aria-label="Hand the case over" onSubmit={(e) => { e.preventDefault(); void run(transferCaseAction({ id, queueId: queue?.id ?? '' }), 'The case was handed over.', () => setQueue(null)); }}>
              <ChoicePicker label="Hand to a queue" source="crm-queues" choice={queue} onChoice={setQueue} placeholder="Choose a queue" clearable={false} />
              <button type="submit" className={buttonClass} disabled={busy || queue === null}>Hand over</button>
            </form>
          ) : null}
          {suggested.length === 0 ? null : (
            <section className={`${cardClass} space-y-2`} aria-label="Help articles that may fit">
              <h3 className="text-sm font-bold text-fg-strong">Articles that may help</h3>
              <ul className="space-y-1.5 text-sm">
                {suggested.map((a) => (
                  <li key={a.id} className="space-y-0.5">
                    <span className="block font-semibold">{a.title}</span>
                    {a.summary === null ? null : <span className="block text-xs text-fg-muted">{a.summary}</span>}
                    {can.update ? <button type="button" className={buttonClass} onClick={() => void run(noteArticleOnCaseAction({ articleId: a.id, caseId: id }), 'The article is noted on the case.')}>Used on this case</button> : null}
                  </li>
                ))}
              </ul>
            </section>
          )}
          <section className={`${cardClass} space-y-2`} aria-label="Returns and credit notes">
            <h3 className="text-sm font-bold text-fg-strong">Returns and credit notes</h3>
            {row.orderId === null ? <p className="text-sm text-fg-muted">Name the order this case is about to tie returns and credit notes to it.</p> : null}
            {detail === null || detail.links.length === 0 ? null : <ul className="space-y-1 text-sm">{detail.links.map((l) => <li key={l.id}>{l.label}</li>)}</ul>}
            {detail === null || detail.linkable.length === 0 || !can.update ? null : (
              <ul className="space-y-1 text-sm">
                {detail.linkable.map((l) => (
                  <li key={`${l.kind}-${l.refId}`} className="flex flex-wrap items-center justify-between gap-2">
                    <span>{l.label}</span>
                    <button type="button" className={buttonClass} onClick={() => void run(linkCaseDocumentAction({ id, kind: l.kind, refId: l.refId }), 'It was tied to the case.')}>Tie to this case</button>
                  </li>
                ))}
              </ul>
            )}
            {row.orderId === null ? null : <p className="text-xs text-fg-muted">Start a return or a credit note from the order itself; it appears here to tie to the case.</p>}
          </section>
        </aside>
      </div>
    </Modal>
  );
}
