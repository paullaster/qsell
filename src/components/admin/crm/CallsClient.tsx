'use client';

import { use, useEffect, useId, useState } from 'react';
import { Plus } from 'lucide-react';
import { callListAction, callTotalsAction, logCallAction } from '@/server/domains/crm/call-actions';
import type { CallRow, CallTotals } from '@/server/domains/crm/calls';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { Modal } from '@/components/ui/Modal';
import { SegmentedChoice } from '@/components/ui/SegmentedChoice';
import { usePagedList } from '@/components/ui/usePagedList';
import { Chip, Field, LoadFailed, Message, PageHeader, attempt, buttonClass, fieldClass, primaryClass, type Notice } from '@/components/ui/screen-kit';
import { DataList, type Column } from '@/components/ui/data-list/DataList';
import { FigureTiles, FilterPanel } from '@/components/ui/data-list/ListParts';
import { useWhen } from '@/components/business-time';
import { CALL_DIRECTIONS, CALL_RESULTS, EMPTY_CALL_FILTER, lengthWords, type CallFilter } from '@/lib/crm-calls';
import type { Choice } from '@/lib/payment-options';

type First = Extract<Awaited<ReturnType<typeof callListAction>>, { ok: true }>;

export function CallsClient({ firstPage }: { firstPage: ReturnType<typeof callListAction> }) {
  const first = use(firstPage);
  if (!first.ok) return <LoadFailed error={first.error} />;
  return <Calls first={first} />;
}

const whole = (n: number): string => n.toLocaleString('en-KE', { maximumFractionDigits: 0 });

function Calls({ first }: { first: First }) {
  const when = useWhen();
  const [filter, setFilter] = useState<CallFilter>(EMPTY_CALL_FILTER);
  const [customer, setCustomer] = useState<Choice | null>(null);
  const [totals, setTotals] = useState<CallTotals | null>(null);
  const [stamp, setStamp] = useState(0);
  const [notice, setNotice] = useState<Notice>(null);
  const [logging, setLogging] = useState(false);
  const query = filter.query.trim();
  const list = usePagedList<CallRow, CallFilter>({
    load: async (f, cursor) => {
      const res = await callListAction({ ...f, cursor });
      return res.ok ? { ok: true as const, data: { rows: res.data.rows, nextCursor: res.data.nextCursor } } : res;
    },
    filters: { ...filter, query },
    initialPage: { ok: true, data: { rows: first.data.rows, nextCursor: first.data.nextCursor } },
  });
  const signature = JSON.stringify({ ...filter, query });
  useEffect(() => {
    let current = true;
    const wait = setTimeout(() => {
      void callTotalsAction(JSON.parse(signature)).then((r) => {
        if (current && r.ok) setTotals(r.data);
      });
    }, 250);
    return () => {
      current = false;
      clearTimeout(wait);
    };
  }, [signature, stamp]);
  const inUse = (filter.direction === '' ? 0 : 1) + (filter.result === '' ? 0 : 1) + (filter.customerId === '' ? 0 : 1);
  const columns: Column<CallRow>[] = [
    { id: 'who', header: 'With', card: 'title', cell: (r) => (<><span className="block font-semibold text-fg-strong">{r.customerName ?? r.leadName ?? ''}</span><span className="block text-xs font-normal text-fg-muted">{[r.contactName, r.number, r.caseNumber === null ? null : `Case ${r.caseNumber}`].filter((x): x is string => x !== null).join(' · ')}</span></>) },
    { id: 'when', header: 'When', width: 'w-[16%]', card: 'subtitle', cell: (r) => when(r.startedAt) },
    { id: 'direction', header: 'Direction', width: 'w-[13%]', cell: (r) => CALL_DIRECTIONS[r.direction] },
    { id: 'result', header: 'How it went', width: 'w-[14%]', card: 'status', cell: (r) => <Chip tone={r.result === 'reached' ? 'green' : 'gray'}>{CALL_RESULTS[r.result]}</Chip> },
    { id: 'length', header: 'Length', width: 'w-[8%]', align: 'right', cell: (r) => lengthWords(r.durationSeconds) },
    { id: 'summary', header: 'What was said', width: 'w-[26%]', card: 'detail', cell: (r) => r.summary ?? '' },
  ];
  return (
    <div className="w-full space-y-5">
      <PageHeader title="Calls" intro="Phone calls with customers and leads." actions={first.data.can.log ? <button type="button" className={primaryClass} onClick={() => setLogging(true)}><Plus className="mr-1 inline h-4 w-4" aria-hidden /> Log a call</button> : null} />
      <Message notice={notice} />
      <FigureTiles
        label="Figures for this list"
        tiles={[
          { key: 'count', title: 'Calls', body: <span className="text-2xl font-bold tabular-nums">{whole(totals?.count ?? 0)}</span> },
          { key: 'reached', title: 'Spoke to them', body: <span className="text-2xl font-bold tabular-nums">{whole(totals?.reached ?? 0)}</span> },
          { key: 'minutes', title: 'Minutes on the phone', body: <span className="text-2xl font-bold tabular-nums">{whole(totals?.minutes ?? 0)}</span> },
        ]}
      />
      <FilterPanel
        search={filter.query}
        onSearch={(q) => setFilter((f) => ({ ...f, query: q }))}
        searchPlaceholder="Customer, number or words"
        inUse={inUse}
        onClear={() => { setFilter(EMPTY_CALL_FILTER); setCustomer(null); }}
        main={
          <>
            <ChoicePicker label="Direction" source="crm-call-directions" choice={filter.direction === '' ? null : { id: filter.direction, label: CALL_DIRECTIONS[filter.direction] }} onChoice={(c) => setFilter((f) => ({ ...f, direction: (c?.id ?? '') as CallFilter['direction'] }))} placeholder="Either way" clearable />
            <ChoicePicker label="How it went" source="crm-call-results" choice={filter.result === '' ? null : { id: filter.result, label: CALL_RESULTS[filter.result] }} onChoice={(c) => setFilter((f) => ({ ...f, result: (c?.id ?? '') as CallFilter['result'] }))} placeholder="Any" clearable />
            <ChoicePicker label="Customer" source="trade-customers" choice={customer} onChoice={(c) => { setCustomer(c); setFilter((f) => ({ ...f, customerId: c?.id ?? '' })); }} placeholder="Any customer" clearable />
          </>
        }
      />
      {list.phase === 'error' ? <p role="alert" className="text-sm text-red-700">{list.error} <button type="button" className={buttonClass} onClick={list.retry}>Try again</button></p> : null}
      <DataList label="Calls" rows={list.rows} rowKey={(r) => r.id} rowTestId="call-row" columns={columns} loading={list.phase === 'loading'} empty={query === '' && inUse === 0 ? 'No calls logged yet.' : 'No call matches that.'} onMore={list.cursor === null ? undefined : list.loadMore} moreBusy={list.phase === 'more'} />
      {logging ? <CallDialog onClose={() => setLogging(false)} onSaved={() => { setLogging(false); setNotice({ kind: 'ok', text: 'The call is logged.' }); list.reload(); setStamp((n) => n + 1); }} /> : null}
    </div>
  );
}

/** The local clock time as `YYYY-MM-DDTHH:MM`, for the field's default. */
const localNow = (): string => {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
};

function CallDialog({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const uid = useId();
  const [about, setAbout] = useState<'customer' | 'lead'>('customer');
  const [subject, setSubject] = useState<Choice | null>(null);
  const [contact, setContact] = useState<Choice | null>(null);
  const [direction, setDirection] = useState<Choice>({ id: 'out', label: CALL_DIRECTIONS.out });
  const [result, setResult] = useState<Choice>({ id: 'reached', label: CALL_RESULTS.reached });
  const [startedAt, setStartedAt] = useState(() => localNow());
  const [minutes, setMinutes] = useState('');
  const [number, setNumber] = useState('');
  const [summary, setSummary] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    setError(null);
    const r = await attempt(logCallAction({ customerId: about === 'customer' ? (subject?.id ?? '') : '', leadId: about === 'lead' ? (subject?.id ?? '') : '', contactId: contact?.id ?? '', direction: direction.id, result: result.id, number, startedAt: new Date(startedAt).toISOString(), durationMinutes: minutes, summary }));
    setBusy(false);
    if (r.ok) onSaved();
    else setError(r.error);
  };
  return (
    <Modal title="Log a call" onClose={onClose} extraWide>
      <form className="space-y-4" aria-label="Call" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        {error === null ? null : <p role="alert" className="text-sm text-red-700">{error}</p>}
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <SegmentedChoice label="With" value={about} options={[{ value: 'customer', label: 'A customer' }, { value: 'lead', label: 'A lead' }]} onChange={(v) => { setAbout(v); setSubject(null); setContact(null); }} />
          {about === 'customer' ? <ChoicePicker label="Customer" source="trade-customers" choice={subject} onChoice={(c) => { setSubject(c); setContact(null); }} placeholder="Find the customer" clearable={false} /> : <ChoicePicker label="Lead" source="crm-lead-pick" choice={subject} onChoice={setSubject} placeholder="Find the lead" clearable={false} />}
          {about === 'customer' && subject !== null ? <ChoicePicker key={subject.id} label="Person" source="crm-customer-contacts" filters={{ customer: subject.id }} choice={contact} onChoice={setContact} placeholder="Not named" clearable /> : null}
          <ChoicePicker label="Who called" source="crm-call-directions" choice={direction} onChoice={(c) => c !== null && setDirection(c)} clearable={false} />
          <ChoicePicker label="How it went" source="crm-call-results" choice={result} onChoice={(c) => c !== null && setResult(c)} clearable={false} />
          <Field id={`${uid}-w`} label="Started"><input id={`${uid}-w`} type="datetime-local" className={fieldClass} value={startedAt} onChange={(e) => setStartedAt(e.target.value)} /></Field>
          <Field id={`${uid}-m`} label="Minutes" hint="Empty for none."><input id={`${uid}-m`} className={fieldClass} inputMode="numeric" value={minutes} onChange={(e) => setMinutes(e.target.value)} maxLength={4} autoComplete="off" /></Field>
          <Field id={`${uid}-n`} label="Number spoken to"><input id={`${uid}-n`} className={fieldClass} inputMode="tel" value={number} onChange={(e) => setNumber(e.target.value)} maxLength={40} autoComplete="off" /></Field>
        </div>
        <Field id={`${uid}-s`} label="What was said"><textarea id={`${uid}-s`} className={`${fieldClass} min-h-24`} value={summary} onChange={(e) => setSummary(e.target.value)} maxLength={2000} /></Field>
        <div className="flex flex-wrap gap-2">
          <button type="submit" className={primaryClass} disabled={busy || subject === null}>{busy ? 'Saving…' : 'Log the call'}</button>
          <button type="button" className={buttonClass} onClick={onClose} disabled={busy}>Close</button>
        </div>
      </form>
    </Modal>
  );
}
