'use client';

import { LiveRegion } from '@/components/feedback/LiveRegion';
import { Tell } from '@/components/feedback/Tell';
import Link from 'next/link';
import { use, useEffect, useId, useMemo, useState } from 'react';
import { BadgeCheck, CalendarClock, Pencil, PhoneCall, Plus, RotateCcw, UserPlus, UserX } from 'lucide-react';
import { assignLeadsAction, convertLeadAction, createLeadAction, importLeadsAction, leadListAction, leadTotalsAction, setLeadStatusAction, updateLeadAction } from '@/server/domains/crm/lead-actions';
import type { LeadRow, LeadTotals } from '@/server/domains/crm/leads';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { Modal } from '@/components/ui/Modal';
import { usePagedList } from '@/components/ui/usePagedList';
import { Chip, Field, LoadFailed, Message, PageHeader, attempt, buttonClass, fieldClass, primaryClass, type Notice } from '@/components/ui/screen-kit';
import { DataList, type Column } from '@/components/ui/data-list/DataList';
import { BulkBar, FigureTiles, FilterPanel, QuickViews } from '@/components/ui/data-list/ListParts';
import { RowActions } from '@/components/ui/data-list/RowActions';
import { EMPTY_LEAD_FILTER, LEAD_SORTS, LEAD_STATUSES, leadFiltersInUse, parseLeadPaste, type LeadFilter, type LeadSort, type LeadStatus } from '@/lib/crm-leads';
import { ActivityDialog } from './ActivityDialog';
import type { Choice } from '@/lib/payment-options';

type First = Extract<Awaited<ReturnType<typeof leadListAction>>, { ok: true }>;

export function LeadsClient({ firstPage }: { firstPage: ReturnType<typeof leadListAction> }) {
  const first = use(firstPage);
  if (!first.ok) return <LoadFailed error={first.error} />;
  return <Leads first={first} />;
}

const whole = (n: number): string => n.toLocaleString('en', { maximumFractionDigits: 0 });
const VIEWS: { id: string; label: string; set: Partial<LeadFilter> }[] = [
  { id: 'all', label: 'All', set: {} },
  { id: 'mine', label: 'Mine', set: { owner: 'me' } },
  { id: 'free', label: 'Nobody has taken', set: { owner: 'none' } },
  { id: 'new', label: 'New', set: { status: 'new' } },
  { id: 'qualified', label: 'Qualified', set: { status: 'qualified' } },
];
const tone = (s: LeadStatus): 'green' | 'amber' | 'red' | 'sky' | 'gray' => ({ new: 'sky', contacted: 'amber', qualified: 'green', disqualified: 'gray', converted: 'green' }[s] as 'green' | 'amber' | 'sky' | 'gray');

const convertWords = (existing: Choice | null): string => (existing === null ? 'Make a new customer' : 'Link to this customer');

function OpenCustomer({ id }: { id: string | null }) {
  return id === null ? null : <Link className={buttonClass} href={`/admin/customers/${id}`}>Open the customer</Link>;
}

function Leads({ first }: { first: First }) {
  const [filter, setFilter] = useState<LeadFilter>(EMPTY_LEAD_FILTER);
  const [picked, setPicked] = useState<Record<string, Choice | null>>({});
  const [totals, setTotals] = useState<LeadTotals | null>(null);
  const [stamp, setStamp] = useState(0);
  const [notice, setNotice] = useState<Notice>(null);
  const [editing, setEditing] = useState<LeadRow | 'new' | null>(null);
  const [converting, setConverting] = useState<LeadRow | null>(null);
  const [disqualifying, setDisqualifying] = useState<LeadRow | null>(null);
  const [importing, setImporting] = useState(false);
  const [following, setFollowing] = useState<LeadRow | null>(null);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const can = first.data.can;
  const query = filter.query.trim();
  const patch = (p: Partial<LeadFilter>) => setFilter((f) => ({ ...f, ...p }));

  const list = usePagedList<LeadRow, LeadFilter>({
    load: async (f, cursor) => {
      const res = await leadListAction({ ...f, cursor });
      return res.ok ? { ok: true as const, data: { rows: res.data.rows, nextCursor: res.data.nextCursor } } : res;
    },
    filters: { ...filter, query },
    initialPage: { ok: true, data: { rows: first.data.rows, nextCursor: first.data.nextCursor } },
  });
  const signature = JSON.stringify({ ...filter, sort: 'newest', query });
  useEffect(() => {
    let current = true;
    const wait = setTimeout(() => {
      void leadTotalsAction(JSON.parse(signature)).then((r) => {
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
    list.reload();
    setStamp((n) => n + 1);
  };
  const step = async (call: Promise<{ ok: boolean; error?: string }>, done: string) => {
    setNotice(null);
    const r = await attempt(call);
    if (r.ok) changed(done);
    else setNotice({ kind: 'error', text: 'error' in r && r.error !== undefined ? r.error : 'That did not work.' });
  };

  const shown = new Set(list.rows.filter((r) => r.status !== 'converted').map((r) => r.id));
  const live = new Set([...ticked].filter((id) => shown.has(id)));
  const toggle = (id: string) => setTicked((t) => { const n = new Set(t); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const allTicked = shown.size > 0 && [...shown].every((id) => live.has(id));

  const inUse = leadFiltersInUse(filter);
  const activeView = useMemo(() => VIEWS.find((v) => v.id !== 'all' && Object.entries(v.set).every(([k, val]) => filter[k as keyof LeadFilter] === val) && inUse === Object.keys(v.set).length)?.id ?? (inUse === 0 ? 'all' : ''), [filter, inUse]);
  const applyView = (id: string) => {
    const v = VIEWS.find((x) => x.id === id);
    if (v === undefined) return;
    setFilter({ ...EMPTY_LEAD_FILTER, sort: filter.sort, query: filter.query, ...v.set });
    setPicked((x) => ({ sort: x.sort ?? null }));
  };
  const clear = () => {
    setFilter({ ...EMPTY_LEAD_FILTER, sort: filter.sort });
    setPicked((x) => ({ sort: x.sort ?? null }));
  };

  const columns: Column<LeadRow>[] = [
    {
      id: 'lead',
      header: 'Lead',
      card: 'title',
      sort: { asc: 'name', desc: 'name_desc' },
      cell: (r) => (
        <>
          <span className="block font-semibold text-fg-strong">{r.name}</span>
          {r.businessName === null ? null : <span className="block text-xs font-normal text-fg-muted">{r.businessName}</span>}
        </>
      ),
    },
    {
      id: 'reach',
      header: 'Reach them on',
      width: 'w-[18%]',
      card: 'subtitle',
      cell: (r) => (
        <>
          {r.phone === null ? null : <span className="block tabular-nums">{r.phone}</span>}
          {r.email === null ? null : <span className="block text-xs font-normal break-all text-fg-muted">{r.email}</span>}
        </>
      ),
    },
    { id: 'source', header: 'Source', width: 'w-[10%]', cell: (r) => r.sourceName ?? '' },
    { id: 'interest', header: 'Wants', width: 'w-[14%]', cell: (r) => r.interest ?? '' },
    {
      id: 'score',
      header: 'Score',
      width: 'w-[7%]',
      align: 'right',
      sort: { asc: 'score' },
      cell: (r) => (r.scoreReasons.length === 0 ? <span className="tabular-nums">{r.score}</span> : <span className="tabular-nums" title={r.scoreReasons.join('\n')}>{r.score}</span>),
    },
    {
      id: 'status',
      header: 'State',
      width: 'w-[13%]',
      card: 'status',
      cell: (r) => (
        <span className="flex flex-wrap items-center gap-1.5">
          <Chip tone={tone(r.status)}>{LEAD_STATUSES[r.status]}</Chip>
          {r.ownerName === null ? null : <span className="text-xs font-normal text-fg-muted">{r.ownerName}</span>}
        </span>
      ),
    },
    {
      id: 'actions',
      header: 'Actions',
      width: 'w-[12%]',
      card: 'detail',
      cell: (r) =>
        r.status === 'converted' ? (
          <OpenCustomer id={r.customerId} />
        ) : (
          <RowActions
            subject={r.name}
            actions={[
              { id: 'follow', label: 'Follow up', icon: CalendarClock, pinned: true, onSelect: () => setFollowing(r) },
              ...(can.convert && r.status !== 'disqualified'
                ? [{ id: 'convert', label: 'Make a customer', icon: UserPlus, pinned: true, primary: true, onSelect: () => setConverting(r) }]
                : []),
              ...(can.update ? [{ id: 'edit', label: 'Edit', icon: Pencil, onSelect: () => setEditing(r) }] : []),
              ...(can.update && r.status === 'new'
                ? [{ id: 'contacted', label: 'Mark contacted', icon: PhoneCall, onSelect: () => void step(setLeadStatusAction({ id: r.id, status: 'contacted' }), `${r.name} is marked contacted.`) }]
                : []),
              ...(can.update && (r.status === 'new' || r.status === 'contacted')
                ? [{ id: 'qualified', label: 'Mark qualified', icon: BadgeCheck, onSelect: () => void step(setLeadStatusAction({ id: r.id, status: 'qualified' }), `${r.name} is qualified.`) }]
                : []),
              ...(can.update && r.status === 'disqualified'
                ? [{ id: 'reopen', label: 'Reopen', icon: RotateCcw, onSelect: () => void step(setLeadStatusAction({ id: r.id, status: 'new' }), `${r.name} is a new lead again.`) }]
                : []),
              ...(can.update && r.status !== 'disqualified'
                ? [{ id: 'notfit', label: 'Not a fit', icon: UserX, danger: true, onSelect: () => setDisqualifying(r) }]
                : []),
            ]}
          />
        ),
    },
  ];

  return (
    <div className="w-full space-y-5">
      <PageHeader
        title="Leads"
        intro="People who may buy, before they are customers."
        actions={
          <span className="flex flex-wrap gap-2">
            {can.import ? <button type="button" className={buttonClass} onClick={() => setImporting(true)}>Paste a list</button> : null}
            {can.create ? (
              <button type="button" className={primaryClass} onClick={() => setEditing('new')}>
                <Plus className="mr-1 inline h-4 w-4" aria-hidden /> Add a lead
              </button>
            ) : null}
          </span>
        }
      />
      <Message notice={notice} />
      <FigureTiles
        label="Figures for this list"
        tiles={[
          { key: 'count', title: 'Leads', body: <span className="text-2xl font-bold tabular-nums">{totals === null ? '' : whole(totals.count)}</span> },
          { key: 'new', title: 'New', pressLabel: 'Show the new leads', onPress: () => applyView('new'), body: <span className="text-2xl font-bold tabular-nums">{totals === null ? '' : whole(totals.fresh)}</span> },
          { key: 'qualified', title: 'Qualified', pressLabel: 'Show the qualified leads', onPress: () => applyView('qualified'), body: <span className="text-2xl font-bold tabular-nums">{totals === null ? '' : whole(totals.qualified)}</span> },
          { key: 'free', title: 'Nobody has taken', pressLabel: 'Show the leads nobody has taken', onPress: () => applyView('free'), ...(totals !== null && totals.unowned > 0 ? { tone: 'attention' as const } : {}), body: <span className="text-2xl font-bold tabular-nums">{totals === null ? '' : whole(totals.unowned)}</span> },
        ]}
      />
      <QuickViews views={VIEWS} active={activeView} onPick={applyView} />
      <FilterPanel
        search={filter.query}
        onSearch={(q) => patch({ query: q })}
        searchPlaceholder="Name, business, phone, email or what they want"
        inUse={inUse}
        onClear={clear}
        main={
          <>
            <ChoicePicker label="State" source="crm-lead-statuses" choice={picked.status ?? (filter.status === '' ? null : { id: filter.status, label: LEAD_STATUSES[filter.status] })} onChoice={(c) => { setPicked((x) => ({ ...x, status: c })); patch({ status: (c?.id ?? '') as LeadFilter['status'] }); }} placeholder="Any state" clearable />
            <ChoicePicker label="Source" source="crm-lead-sources" choice={picked.sourceId ?? null} onChoice={(c) => { setPicked((x) => ({ ...x, sourceId: c })); patch({ sourceId: c?.id ?? '' }); }} placeholder="Any source" clearable />
            <ChoicePicker label="Owner" source="crm-lead-owners" choice={picked.owner ?? (filter.owner === '' ? null : { id: filter.owner, label: filter.owner === 'me' ? 'Mine' : 'Nobody has taken it' })} onChoice={(c) => { setPicked((x) => ({ ...x, owner: c })); patch({ owner: (c?.id ?? '') as LeadFilter['owner'] }); }} placeholder="Anyone" clearable />
            <ChoicePicker label="Sort" source="crm-lead-sorts" choice={{ id: filter.sort, label: LEAD_SORTS[filter.sort] }} onChoice={(c) => patch({ sort: (c?.id ?? 'newest') as LeadSort })} clearable={false} />
          </>
        }
      />
      {list.phase === 'error' ? (
        <Tell kind="error" title={list.error} actions={[{ label: 'Try again', onSelect: list.retry }]} />
      ) : null}
      <BulkBar count={live.size} noun="lead" error={null} result={null} onClear={() => setTicked(new Set())}>
        {can.update ? (
          <>
            <button type="button" className={buttonClass} onClick={() => void step(assignLeadsAction({ ids: [...live], take: true }), 'The leads are yours now.').then(() => setTicked(new Set()))}>Take them</button>
            <button type="button" className={buttonClass} onClick={() => void step(assignLeadsAction({ ids: [...live], take: false }), 'The leads are free for anyone to take.').then(() => setTicked(new Set()))}>Leave with nobody</button>
          </>
        ) : null}
      </BulkBar>
      <DataList
        label="Leads"
        rows={list.rows}
        rowKey={(r) => r.id}
        rowTestId="lead-row"
        columns={columns}
        selection={can.update ? { ids: live, onToggle: toggle, onToggleAll: () => setTicked(allTicked ? new Set() : new Set(shown)) } : undefined}
        selectLabel={(r) => `Select ${r.name}`}
        sort={filter.sort}
        onSort={(key) => patch({ sort: key as LeadSort })}
        loading={list.phase === 'loading'}
        empty={query === '' && inUse === 0 ? 'No leads yet. Add one, or paste a list.' : 'No lead matches that.'}
        onMore={list.cursor === null ? undefined : list.loadMore}
        moreBusy={list.phase === 'more'}
      />
      {editing === null ? null : <LeadForm lead={editing === 'new' ? null : editing} sources={first.data.sources} onClose={() => setEditing(null)} onSaved={(t) => { setEditing(null); changed(t); }} />}
      {converting === null ? null : <ConvertDialog lead={converting} canCreate onClose={() => setConverting(null)} onDone={(t) => { setConverting(null); changed(t); }} />}
      {disqualifying === null ? null : <DisqualifyDialog lead={disqualifying} onClose={() => setDisqualifying(null)} onDone={(t) => { setDisqualifying(null); changed(t); }} />}
      {following === null ? null : <ActivityDialog activity={null} link={{ leadId: following.id, label: `the lead ${following.name}` }} wide={false} onClose={() => setFollowing(null)} onSaved={(t) => { setFollowing(null); changed(t); }} />}
      {importing ? <ImportDialog onClose={() => setImporting(false)} onDone={(t) => changed(t)} /> : null}
    </div>
  );
}

function LeadForm({ lead, sources, onClose, onSaved }: { lead: LeadRow | null; sources: { id: string; name: string }[]; onClose: () => void; onSaved: (text: string) => void }) {
  const uid = useId();
  const [name, setName] = useState(lead?.name ?? '');
  const [business, setBusiness] = useState(lead?.businessName ?? '');
  const [phone, setPhone] = useState(lead?.phone ?? '');
  const [email, setEmail] = useState(lead?.email ?? '');
  const [source, setSource] = useState<Choice | null>(lead?.sourceId == null ? null : { id: lead.sourceId, label: lead.sourceName ?? '' });
  const [interest, setInterest] = useState(lead?.interest ?? '');
  const [notes, setNotes] = useState(lead?.notes ?? '');
  const [take, setTake] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setBusy(true);
    setError(null);
    const body = { name, businessName: business, phone, email, sourceId: source?.id ?? '', interest, notes };
    const r = await attempt(lead === null ? createLeadAction({ ...body, takeIt: take }) : updateLeadAction({ ...body, id: lead.id, expectedVersion: lead.version }));
    setBusy(false);
    if (r.ok) onSaved(lead === null ? `${name} was added.` : `${name} was saved.`);
    else setError(r.error);
  };
  return (
    <Modal title={lead === null ? 'Add a lead' : `Edit ${lead.name}`} onClose={onClose} wide>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <Tell kind="error" title={error} />
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <Field id={`${uid}-name`} label="Name"><input id={`${uid}-name`} className={fieldClass} value={name} onChange={(e) => setName(e.target.value)} maxLength={120} autoComplete="off" /></Field>
          <Field id={`${uid}-biz`} label="Business"><input id={`${uid}-biz`} className={fieldClass} value={business} onChange={(e) => setBusiness(e.target.value)} maxLength={120} autoComplete="off" /></Field>
          <div><ChoicePicker label="Source" source="crm-lead-sources" choice={source} onChoice={setSource} placeholder={sources.length === 0 ? 'No sources yet' : 'Where did they come from'} clearable /></div>
          <Field id={`${uid}-phone`} label="Phone or WhatsApp number"><input id={`${uid}-phone`} className={fieldClass} value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" maxLength={30} autoComplete="off" placeholder="0712 345 678" /></Field>
          <Field id={`${uid}-email`} label="Email"><input id={`${uid}-email`} className={fieldClass} value={email} onChange={(e) => setEmail(e.target.value)} inputMode="email" maxLength={200} autoComplete="off" /></Field>
          <Field id={`${uid}-want`} label="What they want"><input id={`${uid}-want`} className={fieldClass} value={interest} onChange={(e) => setInterest(e.target.value)} maxLength={300} autoComplete="off" /></Field>
        </div>
        <Field id={`${uid}-notes`} label="Notes"><input id={`${uid}-notes`} className={fieldClass} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={1000} autoComplete="off" /></Field>
        {lead === null ? (
          <label className="flex min-h-10 items-center gap-2 text-sm"><input type="checkbox" checked={take} onChange={(e) => setTake(e.target.checked)} /> I will follow this one up</label>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <button type="submit" className={primaryClass} disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
          <button type="button" className={buttonClass} onClick={onClose} disabled={busy}>Cancel</button>
        </div>
      </form>
    </Modal>
  );
}

function DisqualifyDialog({ lead, onClose, onDone }: { lead: LeadRow; onClose: () => void; onDone: (text: string) => void }) {
  const uid = useId();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal title={`${lead.name} is not a fit`} onClose={onClose}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void (async () => { setBusy(true); setError(null); const r = await attempt(setLeadStatusAction({ id: lead.id, status: 'disqualified', reason })); setBusy(false); if (r.ok) onDone(`${lead.name} is set aside.`); else setError(r.error); })(); }}>
        <Tell kind="error" title={error} />
        <Field id={`${uid}-why`} label="Why not"><input id={`${uid}-why`} className={fieldClass} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} autoComplete="off" /></Field>
        <div className="flex flex-wrap gap-2">
          <button type="submit" className={primaryClass} disabled={busy}>{busy ? 'Saving…' : 'Set aside'}</button>
          <button type="button" className={buttonClass} onClick={onClose} disabled={busy}>Cancel</button>
        </div>
      </form>
    </Modal>
  );
}

function ConvertDialog({ lead, canCreate, onClose, onDone }: { lead: LeadRow; canCreate: boolean; onClose: () => void; onDone: (text: string) => void }) {
  const [existing, setExisting] = useState<Choice | null>(null);
  const [openDeal, setOpenDeal] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const go = async () => {
    setBusy(true);
    setError(null);
    const r = await attempt(convertLeadAction({ id: lead.id, customerId: existing?.id ?? '', openDeal }));
    setBusy(false);
    if (r.ok) onDone(`${lead.name} is now the customer ${r.data.customerName}.${r.data.dealId === null ? '' : ' A deal was opened.'}${r.data.dealError === null ? '' : ` ${r.data.dealError}`}`);
    else setError(r.error);
  };
  return (
    <Modal title={`Make ${lead.name} a customer`} onClose={onClose}>
      <div className="space-y-3">
        <Tell kind="error" title={error} />
        <p className="text-sm text-fg-muted">A new customer card is made from this lead’s details{canCreate ? '' : ' (you may only link to an existing one)'}. Or link the lead to a customer you already have.</p>
        <ChoicePicker label="Link to an existing customer" source="trade-customers" choice={existing} onChoice={setExisting} placeholder="Make a new customer" clearable />
        <label className="flex min-h-10 items-center gap-2 text-sm"><input type="checkbox" checked={openDeal} onChange={(e) => setOpenDeal(e.target.checked)} /> Open a deal with this customer</label>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={primaryClass} disabled={busy} onClick={() => void go()}>{busy ? 'Working…' : convertWords(existing)}</button>
          <button type="button" className={buttonClass} onClick={onClose} disabled={busy}>Cancel</button>
        </div>
      </div>
    </Modal>
  );
}

function ImportDialog({ onClose, onDone }: { onClose: () => void; onDone: (text: string) => void }) {
  const uid = useId();
  const [text, setText] = useState('');
  const [takeThem, setTakeThem] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<{ added: number; skipped: { line: number; error: string }[] } | null>(null);
  // The same reading the server does, shown at once so mistakes are seen before sending.
  const preview = useMemo(() => parseLeadPaste(text), [text]);
  const send = async () => {
    setBusy(true);
    setError(null);
    const r = await attempt(importLeadsAction({ text, takeThem }));
    setBusy(false);
    if (r.ok) {
      setReport(r.data);
      onDone(`${String(r.data.added)} ${r.data.added === 1 ? 'lead was' : 'leads were'} added.`);
    } else setError(r.error);
  };
  return (
    <Modal title="Paste a list of leads" onClose={onClose} wide>
      <div className="space-y-3">
        <Tell kind="error" title={error} />
        <p className="text-sm text-fg-muted">One lead a line: name, phone, email, business, source, what they want. Copy the rows from a spreadsheet, or start with a line naming the columns.</p>
        <Field id={`${uid}-text`} label="The list">
          <textarea id={`${uid}-text`} className={`${fieldClass} min-h-40 font-mono`} value={text} onChange={(e) => { setText(e.target.value); setReport(null); }} spellCheck={false} />
        </Field>
        {text.trim() === '' || report !== null ? null : (
          <p className="text-sm" aria-live="polite" data-quiet>
            {String(preview.rows.length)} {preview.rows.length === 1 ? 'line looks' : 'lines look'} right{preview.problems.length === 0 ? '' : `, ${String(preview.problems.length)} to fix`}.
          </p>
        )}
        <label className="flex min-h-10 items-center gap-2 text-sm"><input type="checkbox" checked={takeThem} onChange={(e) => setTakeThem(e.target.checked)} /> I will follow these up</label>
        {report === null ? null : (
          <LiveRegion as="section" kind="status" className="space-y-1 text-sm">
            <p>{String(report.added)} added{report.skipped.length === 0 ? '.' : `, ${String(report.skipped.length)} not taken:`}</p>
            <ul className="max-h-48 list-disc space-y-0.5 overflow-y-auto pl-5">
              {report.skipped.slice(0, 200).map((s) => <li key={s.line}>Line {s.line}: {s.error}</li>)}
            </ul>
          </LiveRegion>
        )}
        <div className="flex flex-wrap gap-2">
          <button type="button" className={primaryClass} disabled={busy || preview.rows.length + preview.problems.length === 0} onClick={() => void send()}>{busy ? 'Adding…' : 'Add the leads'}</button>
          <button type="button" className={buttonClass} onClick={onClose} disabled={busy}>Close</button>
        </div>
      </div>
    </Modal>
  );
}
