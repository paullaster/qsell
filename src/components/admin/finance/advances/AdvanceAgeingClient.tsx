'use client';

import Link from 'next/link';
import { use, useId, useState } from 'react';
import { advanceAgeingAction } from '@/server/domains/finance/advances/advance-actions';
import { ADVANCE_KIND, AGE_BANDS, ageingQuery, type AdvanceKind, type AgeingFilter } from '@/lib/advance-payment';
import { DataList } from '@/components/ui/data-list/DataList';
import { ExportLinks, FigureTiles } from '@/components/ui/data-list/ListParts';
import { SegmentedChoice } from '@/components/ui/SegmentedChoice';
import { Field, LoadFailed, Message, PageHeader, attempt, buttonClass, fieldClass, money, type Notice } from '@/components/ui/screen-kit';

type Answer = Awaited<ReturnType<typeof advanceAgeingAction>>;
type Data = Extract<Answer, { ok: true }>['data'];

export function AdvanceAgeingClient({ initialPromise }: { initialPromise: Promise<Answer> }) {
  const res = use(initialPromise);
  return res.ok ? <View first={res.data} /> : <LoadFailed error={res.error} />;
}

const KINDS: readonly { value: '' | AdvanceKind; label: string }[] = [
  { value: '', label: 'Any' },
  { value: 'supplier', label: 'Supplier' },
  { value: 'salary', label: 'Salary' },
  { value: 'expense', label: 'Expense' },
];

/** What is still out on advances, by who holds it and how long ago it was paid, the oldest first, so nothing paid is forgotten. */
function View({ first }: { first: Data }) {
  const uid = useId();
  const [data, setData] = useState<Data>(first);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const filter = data.filter;
  const load = async (patch: Partial<AgeingFilter>) => {
    setBusy(true);
    const res = await attempt(advanceAgeingAction({ ...filter, ...patch }));
    setBusy(false);
    if (!res.ok) {
      setNotice({ kind: 'error', text: res.error });
      return;
    }
    setNotice(null);
    setData(res.data);
  };
  const totals = new Map<string, number>();
  for (const l of data.lines) totals.set(l.currency, (totals.get(l.currency) ?? 0) + Math.round(Number(l.total) * 100));
  const older = data.lines.filter((l) => l.oldest > 90).length;

  return (
    <div className="w-full space-y-4">
      <PageHeader
        title="Advances still out"
        actions={
          <>
            {data.can.export ? <ExportLinks base="/api/admin/advance-payments/ageing" query={ageingQuery(filter)} testId="ageing-download" /> : null}
            <Link href="/admin/finance/advances" className={buttonClass}>All advances</Link>
          </>
        }
      />
      <FigureTiles
        label="Figures for this list"
        tiles={[
          { key: 'holders', title: 'Held by', body: <span className="text-2xl font-bold tabular-nums">{data.lines.length.toLocaleString('en-KE')}</span> },
          { key: 'left', title: 'Still out', body: <span className="block space-y-0.5">{[...totals].map(([currency, cents]) => <span key={currency} className="block text-sm tabular-nums"><span className="text-lg font-bold">{money((cents / 100).toFixed(2))}</span> <span className="text-fg-muted">{currency}</span></span>)}</span> },
          { key: 'old', title: 'Over 90 days', body: <span className="text-2xl font-bold tabular-nums">{older.toLocaleString('en-KE')}</span> },
        ]}
      />
      <div className="flex flex-wrap items-end gap-4 rounded-xl border border-line bg-surface-raised p-4">
        <SegmentedChoice label="Kind" value={filter.kind} options={KINDS} onChange={(kind) => void load({ kind })} />
        <Field id={`${uid}-asof`} label="Aged at"><input id={`${uid}-asof`} type="date" value={filter.asOf} onChange={(e) => e.target.value !== '' && void load({ asOf: e.target.value })} className={fieldClass} /></Field>
      </div>
      <Message notice={notice} />
      <div aria-busy={busy} className={busy ? 'opacity-60 transition-opacity' : 'transition-opacity'}>
        <DataList
          label="Advances still out"
          rows={data.lines}
          rowKey={(l) => `${l.kind}${l.holder}${l.currency}`}
          empty="No advance is waiting to be cleared."
          columns={[
            { id: 'name', header: 'Held by', card: 'title', cell: (l) => l.name },
            { id: 'kind', header: 'Kind', width: 'w-[10%]', card: 'subtitle', cell: (l) => ADVANCE_KIND[l.kind] },
            ...AGE_BANDS.map((b) => ({ id: b.id, header: b.label, width: 'w-[11%]', align: 'right' as const, cell: (l: Data['lines'][number]) => (Number(l[b.id]) === 0 ? null : <span className="font-mono tabular-nums">{money(l[b.id])}</span>) })),
            { id: 'total', header: 'Total left', width: 'w-[12%]', align: 'right' as const, card: 'end' as const, cell: (l: Data['lines'][number]) => <span className="font-mono font-bold tabular-nums">{l.currency} {money(l.total)}</span> },
            { id: 'oldest', header: 'Oldest', width: 'w-[8%]', align: 'right' as const, cell: (l: Data['lines'][number]) => `${String(l.oldest)} days` },
          ]}
        />
      </div>
    </div>
  );
}
