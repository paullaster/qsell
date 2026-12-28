'use client';

import Link from 'next/link';
import { use, useEffect, useId, useState } from 'react';
import { recordAssessmentAction, responseListAction, responseTotalsAction, sendSurveyAction } from '@/server/domains/crm/survey-actions';
import type { ResponseRow, ResponseTotals } from '@/server/domains/crm/surveys';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { Modal } from '@/components/ui/Modal';
import { SegmentedChoice } from '@/components/ui/SegmentedChoice';
import { usePagedList } from '@/components/ui/usePagedList';
import { Chip, Field, LoadFailed, Message, PageHeader, attempt, buttonClass, fieldClass, primaryClass, type Notice } from '@/components/ui/screen-kit';
import { DataList, type Column } from '@/components/ui/data-list/DataList';
import { FigureTiles, FilterPanel } from '@/components/ui/data-list/ListParts';
import { useDate } from '@/components/business-time';
import type { Choice } from '@/lib/payment-options';

type First = Extract<Awaited<ReturnType<typeof responseListAction>>, { ok: true }>;
interface Filter {
  templateId: string;
  kind: '' | 'survey' | 'assessment';
  customerId: string;
  low: boolean;
  query: string;
}
const EMPTY: Filter = { templateId: '', kind: '', customerId: '', low: false, query: '' };

export function FeedbackClient({ firstPage }: { firstPage: ReturnType<typeof responseListAction> }) {
  const first = use(firstPage);
  if (!first.ok) return <LoadFailed error={first.error} />;
  return <Feedback first={first} />;
}

function ResultCell({ r }: { r: ResponseRow }) {
  if (r.passed !== null) return <Chip tone={r.passed ? 'green' : 'red'}>{r.passed ? 'Passed' : 'Not passed'}</Chip>;
  return r.nps === null ? null : <span className="tabular-nums">{r.nps} of 10</span>;
}

const assessmentWords = (passed: boolean | null): string => {
  if (passed === null) return 'The assessment was recorded.';
  return passed ? 'The assessment was recorded: passed.' : 'The assessment was recorded: not passed.';
};

const whole = (n: number): string => n.toLocaleString('en-KE', { maximumFractionDigits: 0 });

function Feedback({ first }: { first: First }) {
  const date = useDate();
  const [filter, setFilter] = useState<Filter>(EMPTY);
  const [picked, setPicked] = useState<Record<string, Choice | null>>({});
  const [totals, setTotals] = useState<ResponseTotals | null>(null);
  const [stamp, setStamp] = useState(0);
  const [notice, setNotice] = useState<Notice>(null);
  const [sending, setSending] = useState(false);
  const [assessing, setAssessing] = useState(false);
  const can = first.data.can;
  const list = usePagedList<ResponseRow, Filter>({
    load: async (f, cursor) => {
      const res = await responseListAction({ ...f, cursor });
      return res.ok ? { ok: true as const, data: { rows: res.data.rows, nextCursor: res.data.nextCursor } } : res;
    },
    filters: filter,
    initialPage: { ok: true, data: { rows: first.data.rows, nextCursor: first.data.nextCursor } },
  });
  const signature = JSON.stringify(filter);
  useEffect(() => {
    let current = true;
    const wait = setTimeout(() => {
      void responseTotalsAction(JSON.parse(signature)).then((r) => {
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
  const inUse = (filter.query === '' ? 0 : 1) + (filter.templateId === '' ? 0 : 1) + (filter.kind === '' ? 0 : 1) + (filter.customerId === '' ? 0 : 1) + (filter.low ? 1 : 0);
  const columns: Column<ResponseRow>[] = [
    { id: 'what', header: 'Set of questions', card: 'title', cell: (r) => (<><span className="block font-semibold text-fg-strong">{r.templateName}</span><span className="block text-xs font-normal text-fg-muted">{r.respondent === 'customer' ? 'Answered by the customer' : 'Filled in by staff'}</span></>) },
    { id: 'customer', header: 'Customer', width: 'w-[18%]', card: 'subtitle', cell: (r) => (r.customerId === null ? '' : <Link className="underline-offset-2 hover:underline" href={`/admin/customers/${r.customerId}`}>{r.customerName}</Link>) },
    { id: 'score', header: 'Score', width: 'w-[8%]', align: 'right', cell: (r) => (r.scorePercent === null ? '' : <span className="tabular-nums">{r.scorePercent}%</span>) },
    { id: 'result', header: 'Result', width: 'w-[10%]', card: 'status', cell: (r) => <ResultCell r={r} /> },
    { id: 'comment', header: 'Said', width: 'w-[26%]', cell: (r) => r.comment ?? '' },
    { id: 'when', header: 'When', width: 'w-[10%]', align: 'right', cell: (r) => date(r.createdAt) },
  ];
  return (
    <div className="w-full space-y-5">
      <PageHeader
        title="Feedback"
        intro="What customers said about us, and what staff found on a visit."
        actions={
          <span className="flex flex-wrap gap-2">
            {can.assess ? <button type="button" className={buttonClass} onClick={() => setAssessing(true)}>Fill in an assessment</button> : null}
            {can.send ? <button type="button" className={primaryClass} onClick={() => setSending(true)}>Send a survey</button> : null}
          </span>
        }
      />
      <Message notice={notice} />
      <FigureTiles
        label="Figures for this list"
        tiles={[
          { key: 'count', title: 'Answers', body: <span className="text-2xl font-bold tabular-nums">{totals === null ? '' : whole(totals.count)}</span> },
          { key: 'avg', title: 'Average score', body: <span className="text-2xl font-bold tabular-nums">{totals?.averageScore == null ? '' : `${String(totals.averageScore)}%`}</span> },
          { key: 'nps', title: 'Net promoter score', body: <span className="text-2xl font-bold tabular-nums">{totals?.nps ?? ''}</span> },
          { key: 'share', title: 'Answered of sent', body: <span className="text-2xl font-bold tabular-nums">{totals?.answeredShare == null ? '' : `${String(totals.answeredShare)}%`}</span> },
          { key: 'low', title: 'Low scores', pressLabel: 'Show the low scores', onPress: () => setFilter((f) => ({ ...f, low: true })), ...(totals !== null && totals.lowScores > 0 ? { tone: 'attention' as const } : {}), body: <span className="text-2xl font-bold tabular-nums">{totals === null ? '' : whole(totals.lowScores)}</span> },
        ]}
      />
      <FilterPanel
        search={filter.query}
        onSearch={(q) => setFilter((f) => ({ ...f, query: q }))}
        searchPlaceholder="What was said, or the customer’s name"
        inUse={inUse}
        onClear={() => { setFilter(EMPTY); setPicked({}); }}
        main={
          <>
            <ChoicePicker label="Set of questions" source="crm-survey-templates" choice={picked.templateId ?? null} onChoice={(c) => { setPicked((x) => ({ ...x, templateId: c })); setFilter((f) => ({ ...f, templateId: c?.id ?? '' })); }} placeholder="Any" clearable />
            <ChoicePicker label="Customer" source="trade-customers" choice={picked.customerId ?? null} onChoice={(c) => { setPicked((x) => ({ ...x, customerId: c })); setFilter((f) => ({ ...f, customerId: c?.id ?? '' })); }} placeholder="Any customer" clearable />
            <ChoicePicker label="Kind" source="crm-survey-kinds" choice={filter.kind === '' ? null : { id: filter.kind, label: filter.kind === 'survey' ? 'Survey a customer answers' : 'Assessment staff fill in' }} onChoice={(c) => setFilter((f) => ({ ...f, kind: (c?.id ?? '') as Filter['kind'] }))} placeholder="Any" clearable />
          </>
        }
      />
      {list.phase === 'error' ? <p role="alert" className="text-sm text-red-700">{list.error} <button type="button" className={buttonClass} onClick={list.retry}>Try again</button></p> : null}
      <DataList label="Answers" rows={list.rows} rowKey={(r) => r.id} rowTestId="response-row" columns={columns} loading={list.phase === 'loading'} empty={inUse === 0 ? 'No answers yet. Send a survey or fill in an assessment.' : 'No answer matches that.'} onMore={list.cursor === null ? undefined : list.loadMore} moreBusy={list.phase === 'more'} rowTone={(r) => (r.passed === false ? 'attention' : undefined)} />
      {sending ? <SendDialog onClose={() => setSending(false)} onDone={(t) => { setSending(false); changed(t); }} /> : null}
      {assessing ? <AssessDialog assessments={first.data.assessments} onClose={() => setAssessing(false)} onDone={(t) => { setAssessing(false); changed(t); }} /> : null}
    </div>
  );
}

function SendDialog({ onClose, onDone }: { onClose: () => void; onDone: (text: string) => void }) {
  const [template, setTemplate] = useState<Choice | null>(null);
  const [customer, setCustomer] = useState<Choice | null>(null);
  const [contact, setContact] = useState<Choice | null>(null);
  const [channel, setChannel] = useState<Choice>({ id: 'sms', label: 'Text message' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const send = async () => {
    setBusy(true);
    setError(null);
    const r = await attempt(sendSurveyAction({ templateId: template?.id ?? '', customerId: customer?.id ?? '', contactId: contact?.id ?? '', channel: channel.id }));
    setBusy(false);
    if (!r.ok) setError(r.error);
    else if (r.data.status === 'failed') setError(r.data.error ?? 'It could not be sent.');
    else if (channel.id === 'link') setUrl(r.data.url);
    else onDone('The survey was sent.');
  };
  return (
    <Modal title="Send a survey" onClose={onClose} wide>
      <div className="space-y-3">
        {error === null ? null : <p role="alert" className="text-sm text-red-700">{error}</p>}
        {url === null ? (
          <form className="space-y-3" aria-label="Send a survey" onSubmit={(e) => { e.preventDefault(); void send(); }}>
            <div className="grid gap-3 sm:grid-cols-2">
              <ChoicePicker label="Survey" source="crm-survey-templates" filters={{ kind: 'survey' }} choice={template} onChoice={setTemplate} placeholder="Choose" clearable={false} />
              <ChoicePicker label="Customer" source="trade-customers" choice={customer} onChoice={(c) => { setCustomer(c); setContact(null); }} placeholder="Find the customer" clearable={false} />
              {customer === null ? null : <ChoicePicker key={customer.id} label="Person" source="crm-customer-contacts" filters={{ customer: customer.id }} choice={contact} onChoice={setContact} placeholder="The customer’s own number or address" clearable />}
              <ChoicePicker label="How" source="crm-send-channels" choice={channel} onChoice={(c) => c !== null && setChannel(c)} clearable={false} />
            </div>
            <div className="flex flex-wrap gap-2"><button type="submit" className={primaryClass} disabled={busy || template === null || customer === null}>{busy ? 'Working…' : 'Send'}</button><button type="button" className={buttonClass} onClick={onClose} disabled={busy}>Cancel</button></div>
          </form>
        ) : (
          <div role="status" className="space-y-2 text-sm">
            <p>Give the customer this link. It is not shown again.</p>
            <p className="break-all rounded-lg bg-surface-sunken p-2 font-mono text-xs">{url}</p>
            <button type="button" className={primaryClass} onClick={() => onDone('The link was made.')}>Done</button>
          </div>
        )}
      </div>
    </Modal>
  );
}

function AssessDialog({ assessments, onClose, onDone }: { assessments: First['data']['assessments']; onClose: () => void; onDone: (text: string) => void }) {
  const uid = useId();
  const [template, setTemplate] = useState<Choice | null>(null);
  const [about, setAbout] = useState<'customer' | 'lead'>('customer');
  const [customer, setCustomer] = useState<Choice | null>(null);
  const [answers, setAnswers] = useState<Record<string, string | number>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const chosen = assessments.find((a) => a.id === template?.id);
  const save = async () => {
    setBusy(true);
    setError(null);
    const r = await attempt(recordAssessmentAction({ templateId: template?.id ?? '', ...(about === 'customer' ? { customerId: customer?.id ?? '' } : { leadId: customer?.id ?? '' }), answers }));
    setBusy(false);
    if (r.ok) onDone(assessmentWords(r.data.passed));
    else setError(r.error);
  };
  return (
    <Modal title="Fill in an assessment" onClose={onClose} wide>
      <form className="space-y-4" aria-label="Assessment" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        {error === null ? null : <p role="alert" className="text-sm text-red-700">{error}</p>}
        <div className="grid gap-3 sm:grid-cols-2">
          <ChoicePicker label="Assessment" source="crm-survey-templates" filters={{ kind: 'assessment' }} choice={template} onChoice={(c) => { setTemplate(c); setAnswers({}); }} placeholder="Choose" clearable={false} />
          <SegmentedChoice label="About" value={about} options={[{ value: 'customer', label: 'A customer' }, { value: 'lead', label: 'A lead' }]} onChange={(v) => { setAbout(v); setCustomer(null); }} />
          {about === 'customer' ? <ChoicePicker label="Customer" source="trade-customers" choice={customer} onChoice={setCustomer} placeholder="Find the customer" clearable={false} /> : <ChoicePicker label="Lead" source="crm-lead-pick" choice={customer} onChoice={setCustomer} placeholder="Find the lead" clearable={false} />}
        </div>
        {chosen === undefined ? null : (
          <section className="space-y-4" aria-label="Questions">
            {chosen.intro === null ? null : <p className="text-sm text-fg-muted">{chosen.intro}</p>}
            {chosen.questions.map((q) => (
              <fieldset key={q.id} className="space-y-1.5">
                <legend className="text-sm font-semibold text-fg">{q.text}{q.required ? ' *' : ''}</legend>
                {q.type === 'text' ? <input aria-label={q.text} className={fieldClass} value={String(answers[q.id] ?? '')} onChange={(e) => setAnswers((a) => ({ ...a, [q.id]: e.target.value }))} maxLength={2000} autoComplete="off" /> : null}
                {q.type === 'yes_no' ? <SegmentedChoice label={q.text} hideLabel value={String(answers[q.id] ?? '')} options={[{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }]} onChange={(v) => setAnswers((a) => ({ ...a, [q.id]: v }))} /> : null}
                {q.type === 'choice' ? <SegmentedChoice label={q.text} hideLabel value={String(answers[q.id] ?? '')} options={q.options.map((o) => ({ value: o, label: o }))} onChange={(v) => setAnswers((a) => ({ ...a, [q.id]: v }))} /> : null}
                {q.type === 'rating' || q.type === 'nps' ? <Field id={`${uid}-${q.id}`} label={q.type === 'rating' ? 'From 1 to 5' : 'From 0 to 10'}><input id={`${uid}-${q.id}`} className={`${fieldClass} w-24 text-right tabular-nums`} inputMode="numeric" value={String(answers[q.id] ?? '')} onChange={(e) => setAnswers((a) => ({ ...a, [q.id]: e.target.value }))} maxLength={2} autoComplete="off" /></Field> : null}
              </fieldset>
            ))}
          </section>
        )}
        <div className="flex flex-wrap gap-2"><button type="submit" className={primaryClass} disabled={busy || template === null || customer === null}>{busy ? 'Saving…' : 'Record'}</button><button type="button" className={buttonClass} onClick={onClose} disabled={busy}>Cancel</button></div>
      </form>
    </Modal>
  );
}
