'use client';

import Link from 'next/link';
import { use, useId, useState } from 'react';
import { usePagedList } from '@/components/ui/usePagedList';
import { buttonClass, cardClass, Field, fieldClass, LoadFailed, PageHeader } from '@/components/ui/screen-kit';
import { vendorPerformanceAction } from '@/server/domains/vendors/rgn-actions';
import { periodProblem, shareWords } from '@/lib/vendor-performance';
import { has } from '@/lib/values';

type Page = Extract<Awaited<ReturnType<typeof vendorPerformanceAction>>, { ok: true }>;
type Row = Page['data']['rows'][number];

/** How each vendor's deliveries went over a period: goods refused, notes that came late, and orders closed short. */
export function VendorPerformanceClient({ initial, from: from0, to: to0 }: { initial: ReturnType<typeof vendorPerformanceAction>; from: string; to: string }) {
  const first = use(initial);
  const uid = useId();
  const [from, setFrom] = useState(from0);
  const [to, setTo] = useState(to0);
  const problem = periodProblem(from, to);
  const list = usePagedList<Row, { from: string; to: string }>({ load: (filters, cursor) => vendorPerformanceAction({ ...filters, cursor }), filters: { from, to }, initialPage: first.ok ? first : { ok: true, data: { rows: [], nextCursor: null } } });
  if (!first.ok) return <LoadFailed error={first.error} />;
  return (
    <div className="max-w-5xl space-y-6">
      <PageHeader title="How vendors delivered" intro="Posted notes, by the day the goods arrived." actions={<Link href="/admin/vendors/receipts" className={buttonClass}>Received goods</Link>} />
      <section className={`${cardClass} flex flex-wrap items-end gap-3`} aria-label="Period">
        <Field id={`${uid}-f`} label="First day"><input id={`${uid}-f`} type="date" value={from} onChange={(e) => setFrom(e.target.value)} className={fieldClass} /></Field>
        <Field id={`${uid}-t`} label="Last day"><input id={`${uid}-t`} type="date" value={to} onChange={(e) => setTo(e.target.value)} className={fieldClass} /></Field>
      </section>
      {problem === null ? null : <p role="alert" className="text-sm text-red-700">{problem}</p>}
      {list.phase === 'error' && problem === null ? <p role="alert" className="text-sm text-red-700">{list.error}</p> : null}
      <ul className="space-y-3" aria-label="Vendors">
        {list.rows.map((r) => (
          <li key={r.vendorId} className={`${cardClass} space-y-2`}>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-sm font-bold text-fg-strong"><Link href={`/admin/vendors/${r.vendorId}`} className="hover:underline">{r.vendor}</Link></h2>
              <span className="text-sm text-fg-muted">{r.notes} {r.notes === 1 ? 'delivery' : 'deliveries'}, {r.lines} {r.lines === 1 ? 'line' : 'lines'}</span>
            </div>
            <dl className="grid gap-3 text-sm sm:grid-cols-3">
              <Share label="Refused" words={shareWords(r.refusedPercent, r.refusedLines, r.lines, 'lines')} />
              <Share label="Came after the date wanted" words={`${shareWords(r.latePercent, r.lateNotes, r.datedNotes, 'deliveries')}${r.mostDaysLate > 0 ? `, the latest ${String(r.mostDaysLate)} ${r.mostDaysLate === 1 ? 'day' : 'days'}` : ''}`} />
              <Share label="Orders closed short" words={shareWords(r.shortPercent, r.shortLines, r.closedLines, 'lines')} />
            </dl>
          </li>
        ))}
      </ul>
      {list.phase === 'idle' && list.rows.length === 0 && problem === null ? <p className="text-sm text-fg-muted">No delivery was posted in this period.</p> : null}
      {list.cursor === null ? null : <button type="button" className={buttonClass} onClick={list.loadMore} disabled={list.phase === 'more'}>{list.phase === 'more' ? 'Loading…' : 'Show more'}</button>}
    </div>
  );
}

/** A figure with its label; left out when there is nothing to count. */
function Share({ label, words }: { label: string; words: string }) {
  if (!has(words)) return null;
  return (
    <div>
      <dt className="text-fg-muted">{label}</dt>
      <dd className="font-medium text-fg">{words}</dd>
    </div>
  );
}
