'use client';

import { LiveRegion } from '@/components/feedback/LiveRegion';
import Link from 'next/link';
import { use, useState } from 'react';
import { useRouter } from 'next/navigation';
import { applyAction, type prequalOverviewAction } from '@/server/domains/vendors/prequal-portal-actions';
import { STATUS_WORDS } from '@/lib/prequalification';
import { DataList } from '@/components/ui/data-list/DataList';
import { BulkBar } from '@/components/ui/data-list/ListParts';
import { Chip, LoadFailed, Message, PageHeader, attempt, buttonClass, primaryClass, type Notice } from '@/components/ui/screen-kit';
import { useDate } from '@/components/business-time';

type View = Extract<Awaited<ReturnType<typeof prequalOverviewAction>>, { ok: true }>['data'];

export function PrequalOverviewClient({ viewPromise }: { viewPromise: ReturnType<typeof prequalOverviewAction> }) {
  const res = use(viewPromise);
  return res.ok ? <Overview view={res.data} /> : <LoadFailed error={res.error} />;
}

/** One line of the table: a category the business has applied for or holds, or one it can apply for now. */
type Line =
  | { kind: 'entry'; key: string; name: string; status: string; sent: string | null; validUntil: string | null }
  | { kind: 'open'; key: string; name: string; path: string; lasts: number; needs: readonly string[] };

const whenWords = (l: Line, date: (iso: string) => string): string | null => {
  if (l.kind === 'open') return `Lasts ${String(l.lasts)} months`;
  if (l.validUntil !== null) return `Until ${date(l.validUntil)}`;
  return l.sent === null ? null : `Sent ${date(l.sent)}`;
};

const rowAction = (l: Line, canApply: boolean, busy: boolean, apply: (id: string) => void) => {
  if (l.kind === 'entry') return <Link href={`/vendor/prequalification/${l.key}`} className={buttonClass} aria-label={`Open ${l.name}`}>Open</Link>;
  if (!canApply) return null;
  return <button type="button" className={primaryClass} disabled={busy} onClick={() => apply(l.key)} aria-label={`Apply for ${l.name}`}>Apply</button>;
};

const applyLabel = (busy: boolean, n: number): string => {
  if (busy) return 'Starting…';
  return n > 1 ? `Apply for ${String(n)} categories` : 'Apply';
};

/**
 * Every category in one table: the ones to apply for at the top (apply in the row, or tick several and apply once), then the business's
 * own applications and qualifications newest first, each with where it stands. Nothing is listed twice.
 */
function Overview({ view }: { view: View }) {
  const router = useRouter();
  const date = useDate();
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const available = view.categories.filter((c) => c.accepting && c.mine === null);
  const lines: Line[] = [
    ...available.map((c): Line => ({ kind: 'open', key: c.id, name: c.name, path: c.path, lasts: c.validityMonths, needs: c.missingDocuments })),
    ...view.mine.map((m): Line => ({ kind: 'entry', key: m.id, name: m.categoryName, status: m.status, sent: m.submittedAt, validUntil: m.validUntil })),
  ];

  const apply = async (ids: string[]) => {
    setBusy(true);
    setNotice(null);
    const res = await attempt(applyAction(ids));
    setBusy(false);
    if (!res.ok) {
      setNotice({ kind: 'error', text: res.error });
      return;
    }
    setChosen(new Set());
    const first = res.data.ids[0];
    if (first !== undefined && res.data.ids.length === 1) router.push(`/vendor/prequalification/${first}`);
    else router.refresh();
  };
  const toggle = (key: string) => setChosen((c) => { const n = new Set(c); if (n.has(key)) n.delete(key); else n.add(key); return n; });
  const canTick = view.canApply && available.length > 0;

  return (
    <div className="w-full space-y-4">
      <PageHeader title="Prequalification" actions={<Link href="/vendor" className={buttonClass}>Back</Link>} />
      <Message notice={notice} />
      {view.notActive ? <LiveRegion as="p" kind="status" className="rounded-lg border border-line bg-surface-sunken p-3 text-sm text-fg-muted">You can apply once your business profile is approved.</LiveRegion> : null}
      {!view.canApply && !view.notActive ? <p className="text-xs text-fg-muted">Only the owner or the sales person can apply.</p> : null}
      <BulkBar count={chosen.size} noun="category" onClear={() => setChosen(new Set())}>
        <button type="button" className={primaryClass} disabled={busy} onClick={() => void apply([...chosen])}>{applyLabel(busy, chosen.size)}</button>
      </BulkBar>
      <DataList
        label="Categories"
        rows={lines}
        rowKey={(l) => l.key}
        empty="No category is taking applications right now, and you have not applied for any."
        selection={canTick ? { ids: chosen, onToggle: toggle, onToggleAll: () => setChosen((c) => (available.every((a) => c.has(a.id)) ? new Set() : new Set(available.map((a) => a.id)))) } : undefined}
        selectLabel={(l) => `Select ${l.name}`}
        columns={[
          { id: 'name', header: 'Category', card: 'title', cell: (l) => <span><span className="font-semibold">{l.name}</span>{l.kind === 'open' && l.path !== '' ? <span className="block text-xs text-fg-muted">{l.path}</span> : null}</span> },
          {
            id: 'status', header: 'Status', width: 'w-[20%]', card: 'status',
            cell: (l) => {
              if (l.kind === 'open') return <Chip tone="sky">You can apply</Chip>;
              const s = STATUS_WORDS[l.status] ?? { label: l.status, tone: 'gray' as const };
              return <Chip tone={s.tone}>{s.label}</Chip>;
            },
          },
          { id: 'when', header: 'Sent or valid until', width: 'w-[16%]', card: 'detail', cell: (l) => whenWords(l, date) },
          { id: 'needs', header: 'You will need', width: 'w-[24%]', card: 'detail', cell: (l) => (l.kind === 'open' && l.needs.length > 0 ? l.needs.join(', ') : null) },
          {
            id: 'steps', header: 'Actions', width: 'w-[12%]', align: 'right', card: 'detail',
            cell: (l) => rowAction(l, view.canApply, busy, (id) => void apply([id])),
          },
        ]}
      />
    </div>
  );
}
