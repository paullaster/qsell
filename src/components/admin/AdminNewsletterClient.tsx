'use client';

import { LiveRegion } from '@/components/feedback/LiveRegion';
import { Tell } from '@/components/feedback/Tell';
import { useId, useState } from 'react';
import { Download } from 'lucide-react';
import { exportNewsletterAction, newsletterPageAction, sendNewsletterAction } from '@/server/domains/newsletter/actions';
import { InlineConfirm } from '@/components/ui/InlineConfirm';
import { attempt, buttonClass, cardClass, fieldClass, Message, PageHeader, type Notice } from '@/components/ui/screen-kit';
import { SegmentedChoice } from '@/components/ui/SegmentedChoice';
import { usePagedList } from '@/components/ui/usePagedList';

type Status = 'pending' | 'subscribed' | 'unsubscribed';
interface Row { id: string; email: string; status: Status; createdAt: string; confirmedAt: string | null }

const OPTIONS = [
  { value: 'subscribed', label: 'Subscribed' },
  { value: 'pending', label: 'Waiting to confirm' },
  { value: 'unsubscribed', label: 'Unsubscribed' },
] as const;

/** The people who asked for the shop's news. Only addresses that confirmed are ever exported. */
export function AdminNewsletterClient() {
  const uid = useId();
  const [status, setStatus] = useState<Status>('subscribed');
  const [query, setQuery] = useState('');
  const [totals, setTotals] = useState<Record<Status, number> | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [busy, setBusy] = useState(false);
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  // One id for each message being written, so pressing send twice sends it once.
  const [campaignId, setCampaignId] = useState(() => crypto.randomUUID());

  const list = usePagedList<Row, { status: Status; query: string }>({
    load: async (filters, cursor) => {
      const result = await newsletterPageAction({ status: filters.status, query: filters.query, cursor });
      if (!result.ok) return { ok: false, error: result.error };
      setTotals(result.data.totals);
      return { ok: true, data: { rows: result.data.rows, nextCursor: result.data.nextCursor } };
    },
    filters: { status, query: query.trim() },
  });

  const download = async () => {
    setBusy(true);
    setNotice(null);
    const result = await attempt(exportNewsletterAction());
    setBusy(false);
    if (!result.ok) {
      setNotice({ kind: 'error', text: result.error });
      return;
    }
    const url = URL.createObjectURL(new Blob([result.data], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'newsletter-subscribers.csv';
    link.click();
    URL.revokeObjectURL(url);
    setNotice({ kind: 'ok', text: 'The confirmed addresses were downloaded.' });
  };

  const send = async (mode: 'test' | 'all') => {
    setBusy(true);
    setNotice(null);
    const result = await attempt(sendNewsletterAction({ mode, subject, body, campaignId }));
    setBusy(false);
    if (!result.ok) {
      setNotice({ kind: 'error', text: result.error });
      return;
    }
    if (mode === 'test') {
      setNotice({ kind: 'ok', text: `A test copy was sent to ${result.data.sentTo ?? 'you'}.` });
      return;
    }
    setNotice({ kind: 'ok', text: 'Your message is on its way to everyone who confirmed. It goes out a few at a time, so it can take a while for a long list.' });
    setSubject('');
    setBody('');
    setCampaignId(crypto.randomUUID());
  };
  const ready = subject.trim().length >= 3 && body.trim().length >= 10;
  const audience = totals?.subscribed ?? 0;

  return (
    <div className="w-full space-y-5">
      <PageHeader
        title="Newsletter"
        intro="People who asked for the shop's news. Each one confirms from a link in an email before they are counted, and can unsubscribe from any message."
        actions={<button type="button" className={buttonClass} disabled={busy} onClick={() => void download()}><Download className="mr-1.5 inline h-4 w-4" aria-hidden="true" />Download confirmed (CSV)</button>}
      />
      <Message notice={notice} />
      <section className={`${cardClass} space-y-3`} aria-label="Write to the list">
        <h2 className="text-base font-semibold text-fg-strong">Write to the list</h2>
        <p className="text-sm text-fg-muted">Plain text. Every message carries a link to unsubscribe. Send yourself a test first.</p>
        <div>
          <label htmlFor={`${uid}-subject`} className="mb-1 block text-sm font-medium text-fg">Subject</label>
          <input id={`${uid}-subject`} value={subject} maxLength={150} onChange={(e) => setSubject(e.target.value)} className={fieldClass} autoComplete="off" />
        </div>
        <div>
          <label htmlFor={`${uid}-body`} className="mb-1 block text-sm font-medium text-fg">Message</label>
          <textarea id={`${uid}-body`} value={body} maxLength={10000} rows={8} onChange={(e) => setBody(e.target.value)} className={fieldClass} />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={buttonClass} disabled={busy || !ready} onClick={() => void send('test')}>Send me a test</button>
          {ready && audience > 0 ? (
            <InlineConfirm label={`Send this message to ${String(audience)} subscribers`} action={`Send to ${String(audience)} subscribers`} confirm="Yes, send it" busy={busy} onConfirm={() => void send('all')} />
          ) : (
            <span className="text-xs text-fg-muted">{audience === 0 ? 'Nobody has confirmed yet.' : 'Write a subject and a message to send.'}</span>
          )}
        </div>
      </section>
      {totals === null ? null : <LiveRegion as="p" kind="status" className="text-sm text-fg-muted">{totals.subscribed} subscribed · {totals.pending} waiting to confirm · {totals.unsubscribed} unsubscribed</LiveRegion>}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <SegmentedChoice label="Show" value={status} options={OPTIONS} onChange={setStatus} />
        <div className="w-full sm:w-72">
          <label htmlFor={`${uid}-search`} className="sr-only">Search addresses</label>
          <input id={`${uid}-search`} type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search by email" className={fieldClass} autoComplete="off" />
        </div>
      </div>
      {list.phase === 'error' ? <Tell kind="error" title={list.error} actions={[{ label: 'Try again', onSelect: list.retry }]} /> : null}
      {list.phase === 'loading' ? <p className="text-sm text-fg-muted" aria-busy="true">Loading…</p> : null}
      {list.phase !== 'loading' && list.phase !== 'error' && list.rows.length === 0 ? <p className="rounded-xl border border-line bg-surface-raised p-8 text-center text-sm text-fg-muted">Nobody here yet.</p> : null}
      <ul className="space-y-2" aria-label="Subscribers">
        {list.rows.map((row) => (
          <li key={row.id} className={`${cardClass} flex flex-wrap items-center justify-between gap-2`}>
            <span className="min-w-0 truncate text-sm font-medium text-fg-strong">{row.email}</span>
            <time dateTime={row.createdAt} className="text-xs text-fg-muted">Asked {row.createdAt.slice(0, 10)}{row.confirmedAt === null ? '' : ` · confirmed ${row.confirmedAt.slice(0, 10)}`}</time>
          </li>
        ))}
      </ul>
      {list.cursor === null ? null : <button type="button" className={buttonClass} disabled={list.phase === 'more'} onClick={list.loadMore}>{list.phase === 'more' ? 'Loading…' : 'Show more'}</button>}
    </div>
  );
}
