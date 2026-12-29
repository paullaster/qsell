'use client';

import { LiveRegion } from '@/components/feedback/LiveRegion';
import { Tell } from '@/components/feedback/Tell';
import { use, useEffect, useId, useState } from 'react';
import { assignConversationsAction, attachConversationAction, inboxListAction, inboxTotalsAction, makeCaseFromConversationAction, makeLeadFromConversationAction, openConversationAction, replyAction, setConversationOpenAction } from '@/server/domains/crm/inbox-actions';
import type { ConversationRow, MessageView } from '@/server/domains/crm/inbox';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { Modal } from '@/components/ui/Modal';
import { usePagedList } from '@/components/ui/usePagedList';
import { Chip, Field, LoadFailed, Message, PageHeader, attempt, buttonClass, cardClass, fieldClass, primaryClass, type Notice } from '@/components/ui/screen-kit';
import { DataList, type Column } from '@/components/ui/data-list/DataList';
import { BulkBar, FigureTiles, FilterPanel, QuickViews } from '@/components/ui/data-list/ListParts';
import { useDate } from '@/components/business-time';
import { renderTemplate, templateParamCount, WINDOW_HOURS } from '@/lib/crm-whatsapp';
import { EMPTY_INBOX_FILTER, INBOX_CHANNELS, inboxFiltersInUse, snippet, type InboxFilter } from '@/lib/crm-inbox';
import type { Choice } from '@/lib/payment-options';

type First = Extract<Awaited<ReturnType<typeof inboxListAction>>, { ok: true }>;

export function InboxClient({ firstPage }: { firstPage: ReturnType<typeof inboxListAction> }) {
  const first = use(firstPage);
  if (!first.ok) return <LoadFailed error={first.error} />;
  return <Inbox first={first} />;
}

const whole = (n: number): string => n.toLocaleString('en', { maximumFractionDigits: 0 });
const VIEWS: { id: string; label: string; set: Partial<InboxFilter> }[] = [
  { id: 'open', label: 'Open', set: {} },
  { id: 'unread', label: 'Unread', set: { unread: true } },
  { id: 'mine', label: 'Mine', set: { who: 'me' } },
  { id: 'free', label: 'Nobody has taken', set: { who: 'none' } },
  { id: 'unlinked', label: 'Not attached to a customer', set: { who: 'unlinked' } },
  { id: 'closed', label: 'Closed', set: { status: 'closed' } },
];

function Inbox({ first }: { first: First }) {
  const [filter, setFilter] = useState<InboxFilter>(EMPTY_INBOX_FILTER);
  const [totals, setTotals] = useState<{ count: number; unread: number; unassigned: number; unlinked: number } | null>(null);
  const [stamp, setStamp] = useState(0);
  const [notice, setNotice] = useState<Notice>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const can = first.data.can;
  const query = filter.query.trim();
  const patch = (p: Partial<InboxFilter>) => setFilter((f) => ({ ...f, ...p }));
  const list = usePagedList<ConversationRow, InboxFilter>({
    load: async (f, cursor) => {
      const res = await inboxListAction({ ...f, cursor });
      return res.ok ? { ok: true as const, data: { rows: res.data.rows, nextCursor: res.data.nextCursor } } : res;
    },
    filters: { ...filter, query },
    initialPage: { ok: true, data: { rows: first.data.rows, nextCursor: first.data.nextCursor } },
  });
  const signature = JSON.stringify({ ...filter, query });
  useEffect(() => {
    let current = true;
    const wait = setTimeout(() => {
      void inboxTotalsAction(JSON.parse(signature)).then((r) => {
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
  const live = new Set([...ticked].filter((id) => list.rows.some((r) => r.id === id)));
  const toggle = (id: string) => setTicked((t) => { const n = new Set(t); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const inUse = inboxFiltersInUse(filter);
  const activeView = VIEWS.find((v) => Object.entries({ ...EMPTY_INBOX_FILTER, ...v.set }).every(([k, val]) => filter[k as keyof InboxFilter] === val) && filter.query === '' && filter.channel === '')?.id ?? '';
  const applyView = (id: string) => {
    const v = VIEWS.find((x) => x.id === id);
    if (v !== undefined) setFilter({ ...EMPTY_INBOX_FILTER, query: filter.query, ...v.set });
  };
  const take = async (take_: boolean) => {
    const r = await attempt(assignConversationsAction({ ids: [...live], take: take_ }));
    if (r.ok) {
      setTicked(new Set());
      changed(take_ ? 'The conversations are yours now.' : 'The conversations are free for anyone to take.');
    } else setNotice({ kind: 'error', text: r.error });
  };
  const columns: Column<ConversationRow>[] = [
    {
      id: 'who',
      header: 'From',
      card: 'title',
      cell: (r) => (
        <>
          <button type="button" className={`block text-left underline-offset-2 hover:underline ${r.unread > 0 ? 'font-bold' : 'font-semibold'} text-fg-strong`} onClick={() => setOpen(r.id)}>{r.displayName ?? r.address}</button>
          <span className="block font-mono text-xs font-normal text-fg-muted">{r.address}</span>
        </>
      ),
    },
    { id: 'last', header: 'Latest', card: 'subtitle', cell: (r) => (r.lastBody === null ? '' : <span className={r.unread > 0 ? 'font-semibold' : ''}>{r.lastDirection === 'out' ? 'You: ' : ''}{snippet(r.lastBody)}</span>) },
    { id: 'channel', header: 'Channel', width: 'w-[9%]', cell: (r) => INBOX_CHANNELS[r.channel] },
    {
      id: 'link',
      header: 'Customer',
      width: 'w-[16%]',
      card: 'status',
      cell: (r) => (
        <span className="flex flex-wrap items-center gap-1.5">
          {r.customerName === null ? <Chip tone="amber">Not attached</Chip> : <span>{r.customerName}</span>}
          {r.caseNumber === null ? null : <Chip tone="sky">{r.caseNumber}</Chip>}
          {r.optedOut ? <Chip tone="red">Asked to stop</Chip> : null}
        </span>
      ),
    },
    { id: 'owner', header: 'Owner', width: 'w-[10%]', cell: (r) => r.assignedName ?? '' },
    { id: 'unread', header: 'Unread', width: 'w-[7%]', align: 'right', cell: (r) => (r.unread > 0 ? <span className="tabular-nums font-semibold">{r.unread}</span> : '') },
    { id: 'when', header: 'When', width: 'w-[10%]', align: 'right', cell: (r) => <WhenCell iso={r.lastMessageAt} /> },
  ];
  return (
    <div className="w-full space-y-5">
      <PageHeader title="Inbox" intro="Texts and emails from customers, and your replies." />
      <Message notice={notice} />
      <FigureTiles
        label="Figures for this list"
        tiles={[
          { key: 'count', title: 'Conversations', body: <span className="text-2xl font-bold tabular-nums">{totals === null ? '' : whole(totals.count)}</span> },
          { key: 'unread', title: 'Unread', pressLabel: 'Show the unread conversations', onPress: () => applyView('unread'), ...(totals !== null && totals.unread > 0 ? { tone: 'attention' as const } : {}), body: <span className="text-2xl font-bold tabular-nums">{totals === null ? '' : whole(totals.unread)}</span> },
          { key: 'free', title: 'Nobody has taken', pressLabel: 'Show the conversations nobody has taken', onPress: () => applyView('free'), body: <span className="text-2xl font-bold tabular-nums">{totals === null ? '' : whole(totals.unassigned)}</span> },
          { key: 'unlinked', title: 'Not attached', pressLabel: 'Show the conversations not attached to a customer', onPress: () => applyView('unlinked'), body: <span className="text-2xl font-bold tabular-nums">{totals === null ? '' : whole(totals.unlinked)}</span> },
        ]}
      />
      <QuickViews views={VIEWS} active={activeView} onPick={applyView} />
      <FilterPanel
        search={filter.query}
        onSearch={(q) => patch({ query: q })}
        searchPlaceholder="Name, number, address or subject"
        inUse={inUse}
        onClear={() => setFilter(EMPTY_INBOX_FILTER)}
        main={
          <>
            <ChoicePicker label="Channel" source="crm-inbox-channels" choice={filter.channel === '' ? null : { id: filter.channel, label: INBOX_CHANNELS[filter.channel] }} onChoice={(c) => patch({ channel: (c?.id ?? '') as InboxFilter['channel'] })} placeholder="Any channel" clearable />
            <ChoicePicker label="State" source="crm-inbox-status" choice={{ id: filter.status === '' ? 'all' : filter.status, label: { open: 'Open', closed: 'Closed', '': 'Open and closed' }[filter.status] }} onChoice={(c) => patch({ status: c === null ? '' : (c.id as 'open' | 'closed') })} placeholder="Open and closed" clearable />
          </>
        }
      />
      {list.phase === 'error' ? <Tell kind="error" title={list.error} actions={[{ label: 'Try again', onSelect: list.retry }]} /> : null}
      <BulkBar count={live.size} noun="conversation" error={null} result={null} onClear={() => setTicked(new Set())}>
        {can.reply ? (
          <>
            <button type="button" className={buttonClass} onClick={() => void take(true)}>Take them</button>
            <button type="button" className={buttonClass} onClick={() => void take(false)}>Leave with nobody</button>
          </>
        ) : null}
      </BulkBar>
      <DataList
        label="Conversations"
        rows={list.rows}
        rowKey={(r) => r.id}
        rowTestId="conversation-row"
        columns={columns}
        selection={can.reply ? { ids: live, onToggle: toggle, onToggleAll: () => setTicked(live.size === list.rows.length ? new Set() : new Set(list.rows.map((r) => r.id))) } : undefined}
        selectLabel={(r) => `Select ${r.displayName ?? r.address}`}
        loading={list.phase === 'loading'}
        empty={query === '' && inUse === 0 ? 'No open conversations. Messages customers send arrive here.' : 'No conversation matches that.'}
        onMore={list.cursor === null ? undefined : list.loadMore}
        moreBusy={list.phase === 'more'}
        rowTone={(r) => (r.unread > 0 ? 'attention' : undefined)}
      />
      {open === null ? null : <Thread row={list.rows.find((r) => r.id === open) ?? null} can={can} onClose={() => setOpen(null)} onChanged={changed} />}
    </div>
  );
}

function WhenCell({ iso }: { iso: string }) {
  const date = useDate();
  return <span>{date(iso)}</span>;
}

function Thread({ row, can, onClose, onChanged }: { row: ConversationRow | null; can: First['data']['can']; onClose: () => void; onChanged: (text: string) => void }) {
  const uid = useId();
  const date = useDate();
  const [messages, setMessages] = useState<MessageView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [again, setAgain] = useState(0);
  const [body, setBody] = useState('');
  const [subject, setSubject] = useState('');
  const [customer, setCustomer] = useState<Choice | null>(null);
  const [type, setType] = useState<Choice | null>(null);
  const [oldestFirst, setOldestFirst] = useState(false);
  const [article, setArticle] = useState<Choice | null>(null);
  const [template, setTemplate] = useState<Choice | null>(null);
  const [values, setValues] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const id = row?.id ?? '';
  useEffect(() => {
    if (id === '') return;
    let current = true;
    void attempt(openConversationAction(id)).then((r) => {
      if (!current) return;
      if (r.ok) setMessages(r.data.messages);
      else setError(r.error);
    });
    return () => {
      current = false;
    };
  }, [id, again]);
  if (row === null) return null;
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
  const shown = oldestFirst ? [...(messages ?? [])].reverse() : (messages ?? []);
  return (
    <Modal title={`${INBOX_CHANNELS[row.channel]}: ${row.displayName ?? row.address}`} onClose={onClose} extraWide>
      <div className="grid gap-5 lg:grid-cols-[1fr_20rem]">
        <div className="space-y-4">
          <Tell kind="error" title={error} />
          <section aria-label="Messages" className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-fg-strong">Messages</h3>
              <button type="button" className={buttonClass} onClick={() => setOldestFirst((v) => !v)}>{oldestFirst ? 'Newest first' : 'Oldest first'}</button>
            </div>
            {messages === null ? <p className="text-sm text-fg-muted">Loading…</p> : null}
            <ul className="space-y-2">
              {shown.map((m) => (
                <li key={m.id} className={`rounded-lg border px-3 py-2 text-sm ${m.direction === 'out' ? 'border-indigo-300 bg-surface-sunken' : 'border-line'}`}>
                  <span className="flex flex-wrap items-center gap-2 text-xs text-fg-muted"><strong className="text-fg">{m.direction === 'out' ? (m.sentByName ?? 'Us') : (row.displayName ?? row.address)}</strong><span>{date(m.occurredAt)}</span>{m.status === 'failed' ? <Chip tone="red">Not sent</Chip> : null}{m.pictures > 0 ? <Chip tone="sky">{m.pictures === 1 ? 'A picture is kept' : `${String(m.pictures)} pictures are kept`}</Chip> : null}</span>
                  <span className="mt-1 block whitespace-pre-wrap">{m.body}</span>
                  {m.error === null ? null : <span className="mt-1 block text-xs text-red-700">{m.error}</span>}
                </li>
              ))}
            </ul>
          </section>
          {can.reply ? (
            <form className="space-y-2 rounded-xl border border-line p-3" aria-label="Reply" onSubmit={(e) => { e.preventDefault(); void run(replyAction({ id, body, subject, ...(row.windowOpen || template === null ? {} : { template: { id: template.id, params: values } }) }), 'Your reply was sent.', () => { setBody(''); setTemplate(null); setValues([]); }); }}>
              {row.optedOut ? <LiveRegion as="p" kind="status" className="text-sm text-red-700">This person asked for no more messages. Nothing can be sent until they ask again.</LiveRegion> : null}
              {row.channel === 'email' ? <Field id={`${uid}-sub`} label="Subject"><input id={`${uid}-sub`} className={fieldClass} value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={200} autoComplete="off" placeholder={row.subject ?? ''} /></Field> : null}
              {row.windowOpen ? (
                <ChoicePicker label="Put an article in the reply" source="crm-articles" choice={article} onChoice={(c) => { setArticle(null); if (c !== null) setBody((b) => `${b}${b === '' ? '' : '\n\n'}${c.meta?.audience === 'public' ? `${c.label}: ${window.location.origin}/help/articles/${c.meta.slug ?? ''}` : (c.meta?.body ?? c.label)}`); }} placeholder="Search the help articles" clearable />
              ) : null}
              {row.windowOpen ? (
                <Field id={`${uid}-body`} label="Your reply"><textarea id={`${uid}-body`} className={`${fieldClass} min-h-24`} value={body} onChange={(e) => setBody(e.target.value)} maxLength={4000} disabled={row.optedOut} /></Field>
              ) : (
                <div className="space-y-2">
                  <p className="text-sm text-fg-muted">It is more than {WINDOW_HOURS} hours since they last wrote, so only an approved message can be sent.</p>
                  <ChoicePicker label="Approved message" source="crm-wa-templates" choice={template} onChoice={(c) => { setTemplate(c); setValues(Array.from({ length: templateParamCount(c?.meta?.body ?? '') }, () => '')); }} placeholder="Choose a message" clearable={false} />
                  {template === null ? null : <p className="whitespace-pre-wrap rounded-lg bg-surface-sunken p-2 text-sm">{renderTemplate(template.meta?.body ?? '', values.map((v, n) => (v === '' ? `{{${String(n + 1)}}}` : v)))}</p>}
                  {values.map((v, n) => <Field key={`value-${String(n + 1)}`} id={`${uid}-v${String(n)}`} label={`Value ${String(n + 1)}`}><input id={`${uid}-v${String(n)}`} className={fieldClass} value={v} onChange={(e) => setValues((vs) => vs.map((x, k) => (k === n ? e.target.value : x)))} maxLength={200} autoComplete="off" /></Field>)}
                </div>
              )}
              <button type="submit" className={primaryClass} disabled={busy || row.optedOut}>{busy ? 'Sending…' : 'Send'}</button>
            </form>
          ) : null}
        </div>
        <aside className="space-y-4" aria-label="Conversation steps">
          <section className={`${cardClass} space-y-2`} aria-label="Customer">
            <h3 className="text-sm font-bold text-fg-strong">Customer</h3>
            {row.customerName === null ? <p className="text-sm text-fg-muted">Not attached to a customer.</p> : <p className="text-sm">{row.customerName}</p>}
            {can.reply && row.customerId === null ? (
              <form className="space-y-2" aria-label="Attach to a customer" onSubmit={(e) => { e.preventDefault(); void run(attachConversationAction({ id, customerId: customer?.id ?? '' }), 'The conversation was attached.', () => setCustomer(null)); }}>
                <ChoicePicker label="Attach to" source="trade-customers" choice={customer} onChoice={setCustomer} placeholder="Find the customer" clearable={false} />
                <button type="submit" className={buttonClass} disabled={busy || customer === null}>Attach</button>
              </form>
            ) : null}
          </section>
          {can.reply ? (
            <section className={`${cardClass} space-y-2`} aria-label="Next steps">
              <h3 className="text-sm font-bold text-fg-strong">Next steps</h3>
              <div className="flex flex-wrap gap-2">
                <button type="button" className={buttonClass} disabled={busy} onClick={() => void run(assignConversationsAction({ ids: [id], take: row.assignedTo === null }), row.assignedTo === null ? 'The conversation is yours now.' : 'The conversation is free for anyone to take.')}>{row.assignedTo === null ? 'Take it' : 'Leave it with nobody'}</button>
                <button type="button" className={buttonClass} disabled={busy} onClick={() => void run(setConversationOpenAction({ id, open: row.status === 'closed' }), row.status === 'closed' ? 'The conversation is open again.' : 'The conversation is closed.')}>{row.status === 'closed' ? 'Open it again' : 'Close it'}</button>
                {can.makeLead && row.customerId === null && row.leadId === null ? <button type="button" className={buttonClass} disabled={busy} onClick={() => void run(makeLeadFromConversationAction({ id }), 'A lead was added.')}>Make a lead</button> : null}
              </div>
              {can.makeCase && row.customerId !== null && row.caseId === null ? (
                <form className="space-y-2" aria-label="Open a case" onSubmit={(e) => { e.preventDefault(); void run(makeCaseFromConversationAction({ id, typeId: type?.id ?? '' }), 'A case was opened.', () => setType(null)); }}>
                  <ChoicePicker label="Open a case about" source="crm-case-types" choice={type} onChoice={setType} placeholder="Choose" clearable={false} />
                  <button type="submit" className={buttonClass} disabled={busy || type === null}>Open the case</button>
                </form>
              ) : null}
              {row.caseNumber === null ? null : <p className="text-sm">Case {row.caseNumber}: what is said here is written on it too.</p>}
            </section>
          ) : null}
        </aside>
      </div>
    </Modal>
  );
}
