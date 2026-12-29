'use client';

import { useRouter } from 'next/navigation';
import { useId, useMemo, useState } from 'react';
import { callOffAction, contractLinesAction } from '@/server/domains/vendors/contract-actions';
import { usePagedList } from '@/components/ui/usePagedList';
import { useDebouncedValue } from '@/components/ui/useDebouncedValue';
import { DataList, type Column } from '@/components/ui/data-list/DataList';
import { Field, Message, attempt, buttonClass, cardClass, fieldClass, primaryClass, type Notice } from '@/components/ui/screen-kit';
import type { ContractLine } from './ContractLinesWorkspace';

const PAGE = 50;
const num = `${fieldClass} h-10 w-28 text-right font-mono tabular-nums`;

/**
 * Writing an order from a contract in force: find the items in the contract (a page at a time, searched on the server), say how much of each, and write
 * the order at the contract's prices. What was asked stays while the person searches and pages, so an order can take as many items as the contract has.
 */
export function ContractCallOff({ contractId, currency, ceiling }: { contractId: string; currency: string; ceiling: string | null }) {
  const uid = useId();
  const router = useRouter();
  const [query, setQuery] = useState('');
  const settled = useDebouncedValue(query.trim(), 300);
  const [take, setTake] = useState<Readonly<Record<string, string>>>({});
  const [expectedDate, setExpectedDate] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const filters = useMemo(() => ({ query: settled }), [settled]);

  const list = usePagedList<ContractLine, { query: string }>({
    load: async (f, cursor) => {
      const offset = cursor === null ? 0 : Number(cursor);
      const res = await contractLinesAction(contractId, { query: f.query, offset, limit: PAGE });
      return res.ok ? { ok: true as const, data: { rows: res.data.rows, nextCursor: offset + PAGE < res.data.matching ? String(offset + PAGE) : null } } : res;
    },
    filters,
  });

  const asked = Object.entries(take).filter(([, q]) => q.trim() !== '').map(([lineId, quantity]) => ({ contractLineId: lineId, quantity }));
  const set = (lineId: string, value: string) => setTake((t) => ({ ...t, [lineId]: value }));
  const write = async () => {
    setBusy(true);
    setNotice(null);
    const res = await attempt(callOffAction(contractId, asked, expectedDate, ''));
    setBusy(false);
    if (!res.ok) {
      setNotice({ kind: 'error', text: res.error });
      return;
    }
    router.push(`/admin/vendors/orders/${res.data.id}`);
  };

  const orderWords = asked.length === 0 ? 'Order from this contract' : `Order ${asked.length.toLocaleString('en')} ${asked.length === 1 ? 'item' : 'items'} from this contract`;
  const columns: Column<ContractLine>[] = [
    { id: 'item', header: 'Item', card: 'title', cell: (l) => (<><span className="block font-semibold text-fg-strong">{l.description}</span>{l.specification === '' ? null : <span className="block text-xs font-normal text-fg-muted">{l.specification}</span>}</>) },
    { id: 'unit', header: 'Unit', width: 'w-[9%]', card: 'detail', cell: (l) => l.unit },
    { id: 'price', header: `Agreed price (${currency})`, width: 'w-[14%]', align: 'right', card: 'end', cell: (l) => <span className="font-mono tabular-nums">{l.unitPrice}</span> },
    { id: 'used', header: 'Ordered', width: 'w-[10%]', align: 'right', card: 'detail', cell: (l) => <span className="font-mono tabular-nums">{l.used}</span> },
    { id: 'left', header: 'Left', width: 'w-[10%]', align: 'right', card: 'detail', cell: (l) => (l.left === '' ? null : <span className="font-mono tabular-nums">{l.left}</span>) },
    {
      id: 'order',
      header: 'Order now',
      width: 'w-[14%]',
      align: 'right',
      card: 'detail',
      cell: (l) => <input inputMode="decimal" className={num} value={take[l.id] ?? ''} onChange={(e) => set(l.id, e.target.value)} aria-label={`Order of ${l.description}`} autoComplete="off" />,
    },
  ];

  return (
    <section className={`${cardClass} space-y-3`} aria-label="Order from this contract">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h2 className="text-sm font-bold text-fg-strong">Order from this contract</h2>
        {ceiling === null ? null : <p className="text-sm text-fg-muted">Left under the ceiling: <span className="font-semibold tabular-nums text-fg">{ceiling} {currency}</span></p>}
      </div>
      <Field id={`${uid}-q`} label="Find an item in the contract" hint="Name, code, specification or unit.">
        <input id={`${uid}-q`} type="search" className={fieldClass} value={query} onChange={(e) => setQuery(e.target.value)} autoComplete="off" />
      </Field>
      <DataList
        label="Items in the contract"
        rows={list.rows}
        rowKey={(l) => l.id}
        columns={columns}
        loading={list.phase === 'loading'}
        empty={settled === '' ? 'This contract has no items.' : 'No item in the contract matches that.'}
        onMore={list.cursor === null ? undefined : list.loadMore}
        moreBusy={list.phase === 'more'}
        rowTestId="call-off-row"
        from="2xl"
      />
      {list.phase === 'error' ? <p role="alert" className="text-sm text-red-700">{list.error} <button type="button" className={buttonClass} onClick={list.retry}>Try again</button></p> : null}
      <Message notice={notice} />
      <div className="flex flex-wrap items-end gap-3">
        <Field id={`${uid}-ed`} label="Needed by (optional)"><input id={`${uid}-ed`} type="date" value={expectedDate} onChange={(e) => setExpectedDate(e.target.value)} className={fieldClass} /></Field>
        <button type="button" className={primaryClass} disabled={busy || asked.length === 0} onClick={() => void write()}>
          {busy ? 'Writing…' : orderWords}
        </button>
        {asked.length === 0 ? null : <button type="button" className={buttonClass} onClick={() => setTake({})}>Clear what I asked for</button>}
      </div>
    </section>
  );
}
