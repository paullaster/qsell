'use client';

import Link from 'next/link';
import { use, useRef, useState } from 'react';
import { prequalRegisterAction, takeEntriesAction } from '@/server/domains/vendors/prequal-actions';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { DataList } from '@/components/ui/data-list/DataList';
import { BulkBar, FilterPanel, QuickViews } from '@/components/ui/data-list/ListParts';
import { Chip, LoadFailed, Message, PageHeader, attempt, buttonClass, primaryClass, type Notice } from '@/components/ui/screen-kit';
import { dayWords, daysSince, daysUntil, EXPIRING_DAYS, PREQUAL_SORTS, PREQUAL_VIEWS } from '@/lib/prequal-register';
import { STATUS_WORDS } from '@/lib/prequalification';
import type { Choice } from '@/lib/payment-options';
import { useDate } from '@/components/business-time';

type Answer = Awaited<ReturnType<typeof prequalRegisterAction>>;
type Data = Extract<Answer, { ok: true }>['data'];
type Row = Data['rows'][number];

export function PrequalQueueClient({ initialPromise, asOf, narrowed }: { initialPromise: Promise<Answer>; asOf: string; narrowed: Promise<{ id: string | null; name: string }> }) {
  const res = use(initialPromise);
  const c = use(narrowed);
  return res.ok ? <Register first={res.data} asOf={asOf} startCategory={c.id === null ? null : { id: c.id, label: c.name === '' ? 'This category' : c.name }} /> : <LoadFailed error={res.error} />;
}

const waitedOrDecided = (r: Row, waiting: boolean, asOf: string, date: (iso: string) => string): string | null => {
  if (waiting) {
    const n = daysSince(r.sent, asOf);
    return n === null ? null : dayWords(n);
  }
  return r.decidedAt === null ? null : date(r.decidedAt.toISOString());
};

const score = (r: Row): string | null => (r.totalScore === null || r.maxScore === null ? null : `${String(Number(r.totalScore))} of ${String(Number(r.maxScore))}`);

/**
 * Every prequalification application, one view at a time with the number in each view beside its name, narrowed by a category and a
 * search, newest first (or longest waiting first, a tap away), a page at a time. Ticked applications can be taken for evaluation in one go.
 */
function Register({ first, asOf, startCategory }: { first: Data; asOf: string; startCategory: Choice | null }) {
  const date = useDate();
  const [data, setData] = useState<Data>(first);
  const [view, setView] = useState('waiting');
  const [sort, setSort] = useState('newest');
  const [category, setCategory] = useState<Choice | null>(startCategory);
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = async (next: { view: string; sort: string; category: Choice | null; search: string }, append: boolean) => {
    setBusy(true);
    setNotice(null);
    const res = await attempt(prequalRegisterAction({ view: next.view, sort: next.sort, categoryId: next.category?.id, search: next.search, before: append ? data.next : null }));
    setBusy(false);
    if (!res.ok) {
      setNotice({ kind: 'error', text: res.error });
      return;
    }
    setData((d) => (append ? { ...res.data, rows: [...d.rows, ...res.data.rows] } : res.data));
    if (!append) setTicked(new Set());
  };
  const change = (patch: Partial<{ view: string; sort: string; category: Choice | null; search: string }>, wait = false) => {
    const next = { view, sort, category, search, ...patch };
    if (patch.view !== undefined) setView(patch.view);
    if (patch.sort !== undefined) setSort(patch.sort);
    if (patch.category !== undefined) setCategory(patch.category);
    if (patch.search !== undefined) setSearch(patch.search);
    if (timer.current !== null) clearTimeout(timer.current);
    if (wait) timer.current = setTimeout(() => void load(next, false), 300);
    else void load(next, false);
  };
  const takeTicked = async () => {
    setBusy(true);
    const res = await attempt(takeEntriesAction([...ticked]));
    setBusy(false);
    if (!res.ok) {
      setNotice({ kind: 'error', text: res.error });
      return;
    }
    const { done, failed } = res.data;
    setNotice(failed.length === 0 ? { kind: 'ok', text: `${String(done)} ${done === 1 ? 'application' : 'applications'} taken for evaluation.` } : { kind: 'error', text: `${String(done)} taken, ${String(failed.length)} could not be: ${failed[0]?.reason ?? ''}` });
    await load({ view, sort, category, search }, false);
  };

  const count = (id: string): number => (id in data.figures ? (data.figures as Record<string, number>)[id] ?? 0 : 0);
  const waitingView = view === 'waiting' || view === 'review';
  const takeable = data.rows.filter((r) => ticked.has(r.id) && (r.status === 'submitted' || r.status === 'in_review'));

  return (
    <div className="w-full space-y-4">
      <PageHeader title="Prequalification applications" actions={<Link href="/admin/vendors/categories" className={buttonClass}>Categories</Link>} />
      <QuickViews views={PREQUAL_VIEWS.map((v) => ({ id: v.id, label: `${v.label} (${String(count(v.id))})` }))} active={view} onPick={(v) => change({ view: v })} />
      <FilterPanel
        search={search}
        onSearch={(v) => change({ search: v }, true)}
        searchPlaceholder="Vendor, vendor number or category"
        main={<ChoicePicker label="Category" source="procurement-categories" choice={category} onChoice={(c) => change({ category: c })} placeholder="All categories" />}
        inUse={category === null ? 0 : 1}
        onClear={() => change({ category: null, search: '' })}
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <QuickViews views={PREQUAL_SORTS.map((s) => ({ id: s.id, label: s.label }))} active={sort} onPick={(s) => change({ sort: s })} />
      </div>
      <Message notice={notice} />
      <BulkBar count={takeable.length} noun="application" onClear={() => setTicked(new Set())}>
        <button type="button" className={primaryClass} disabled={busy || takeable.length === 0} onClick={() => void takeTicked()}>Take for evaluation ({takeable.length})</button>
      </BulkBar>
      <div aria-busy={busy} className={busy ? 'opacity-60 transition-opacity' : 'transition-opacity'}>
        <DataList
          label="Applications"
          rows={data.rows}
          rowKey={(r) => r.id}
          href={(r) => `/admin/vendors/prequalification/${r.id}`}
          selection={{ ids: ticked, onToggle: (id) => setTicked((t) => { const n = new Set(t); if (n.has(id)) n.delete(id); else n.add(id); return n; }), onToggleAll: () => setTicked((t) => (data.rows.every((r) => t.has(r.id)) ? new Set() : new Set(data.rows.map((r) => r.id)))) }}
          selectLabel={(r) => `Select the application of ${r.vendorName} for ${r.categoryName}`}
          empty={search !== '' || category !== null ? 'No application matches.' : 'Nothing here.'}
          onMore={data.next === null ? undefined : () => void load({ view, sort, category, search }, true)}
          moreBusy={busy}
          columns={[
            { id: 'vendor', header: 'Vendor', card: 'title', cell: (r) => <span><span className="font-semibold">{r.vendorName}</span>{r.vendorNumber === null ? null : <span className="block text-xs text-fg-muted">{r.vendorNumber}</span>}</span> },
            { id: 'category', header: 'Category', width: 'w-[16%]', card: 'subtitle', cell: (r) => r.categoryName },
            { id: 'sent', header: 'Sent', width: 'w-[11%]', card: 'detail', cell: (r) => date(r.sent) },
            { id: 'waiting', header: waitingView ? 'Waiting' : 'Decided', width: 'w-[9%]', card: 'detail', cell: (r) => waitedOrDecided(r, waitingView, asOf, date) },
            { id: 'evaluators', header: 'Evaluator', width: 'w-[13%]', card: 'detail', cell: (r) => (r.evaluators.length === 0 ? null : r.evaluators.join(', ')) },
            { id: 'score', header: 'Score', width: 'w-[8%]', align: 'right', card: 'detail', cell: score },
            { id: 'until', header: 'Valid until', width: 'w-[12%]', card: 'detail', cell: (r) => { if (r.validUntil === null) return null; const n = daysUntil(r.validUntil, asOf); return <span>{date(r.validUntil)}{n !== null && n >= 0 && n <= EXPIRING_DAYS ? <span className="block text-xs text-amber-700">in {dayWords(n)}</span> : null}</span>; } },
            { id: 'status', header: 'Status', width: 'w-[13%]', card: 'status', cell: (r) => { const s = STATUS_WORDS[r.status] ?? { label: r.status, tone: 'gray' as const }; return <Chip tone={s.tone}>{s.label}</Chip>; } },
          ]}
        />
      </div>
    </div>
  );
}
