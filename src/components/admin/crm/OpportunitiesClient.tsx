'use client';

import { Tell } from '@/components/feedback/Tell';
import Link from 'next/link';
import { use, useEffect, useId, useMemo, useState } from 'react';
import { ArrowRightLeft, CalendarClock, FilePlus2, Pencil, Plus, RotateCcw, Trash2, Trophy, XCircle } from 'lucide-react';
import { assignOpportunitiesAction, createOpportunityAction, forecastAction, markLostAction, markWonAction, moveOpportunityAction, opportunityLinesAction, opportunityListAction, opportunityTotalsAction, raiseQuoteAction, reopenOpportunityAction, updateOpportunityAction } from '@/server/domains/crm/opportunity-actions';
import type { ForecastRow, OppRow, OppTotals } from '@/server/domains/crm/opportunities';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { Modal } from '@/components/ui/Modal';
import { usePagedList } from '@/components/ui/usePagedList';
import { Chip, Field, LoadFailed, Message, PageHeader, attempt, buttonClass, cardClass, fieldClass, primaryClass, type Notice } from '@/components/ui/screen-kit';
import { DataList, type Column } from '@/components/ui/data-list/DataList';
import { BulkBar, FigureTiles, FilterPanel, QuickViews } from '@/components/ui/data-list/ListParts';
import { RowActions } from '@/components/ui/data-list/RowActions';
import { useDate } from '@/components/business-time';
import { EMPTY_OPP_FILTER, OPP_SORTS, OPP_STATUSES, oppFiltersInUse, type OppFilter, type OppSort } from '@/lib/crm-opportunities';
import { ActivityDialog } from './ActivityDialog';
import type { Choice } from '@/lib/payment-options';

type First = Extract<Awaited<ReturnType<typeof opportunityListAction>>, { ok: true }>;

export function OpportunitiesClient({ firstPage }: { firstPage: ReturnType<typeof opportunityListAction> }) {
  const first = use(firstPage);
  if (!first.ok) return <LoadFailed error={first.error} />;
  return <Deals first={first} />;
}

const whole = (n: number): string => n.toLocaleString('en', { maximumFractionDigits: 0 });
const money = (n: number): string => n.toLocaleString('en', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const VIEWS: { id: string; label: string; set: Partial<OppFilter> }[] = [
  { id: 'open', label: 'Open', set: {} },
  { id: 'mine', label: 'Mine', set: { owner: 'me' } },
  { id: 'idle', label: 'Gone quiet', set: { idle: true } },
  { id: 'won', label: 'Won', set: { status: 'won' } },
  { id: 'lost', label: 'Lost', set: { status: 'lost' } },
  { id: 'all', label: 'Everything', set: { status: '' } },
];
const STATUS_TONE = { won: 'green', lost: 'red', open: 'sky' } as const;
const statusTone = (s: keyof typeof STATUS_TONE): 'green' | 'red' | 'sky' => STATUS_TONE[s];

function Deals({ first }: { first: First }) {
  const date = useDate();
  const [filter, setFilter] = useState<OppFilter>(EMPTY_OPP_FILTER);
  const [picked, setPicked] = useState<Record<string, Choice | null>>({});
  const [totals, setTotals] = useState<OppTotals | null>(null);
  const [months, setMonths] = useState<ForecastRow[] | null>(null);
  const [stamp, setStamp] = useState(0);
  const [notice, setNotice] = useState<Notice>(null);
  const [editing, setEditing] = useState<OppRow | 'new' | null>(null);
  const [moving, setMoving] = useState<OppRow | null>(null);
  const [losing, setLosing] = useState<OppRow | null>(null);
  const [following, setFollowing] = useState<OppRow | null>(null);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const can = first.data.can;
  const query = filter.query.trim();
  const patch = (p: Partial<OppFilter>) => setFilter((f) => ({ ...f, ...p }));

  const list = usePagedList<OppRow, OppFilter>({
    load: async (f, cursor) => {
      const res = await opportunityListAction({ ...f, cursor });
      return res.ok ? { ok: true as const, data: { rows: res.data.rows, nextCursor: res.data.nextCursor } } : res;
    },
    filters: { ...filter, query },
    initialPage: { ok: true, data: { rows: first.data.rows, nextCursor: first.data.nextCursor } },
  });
  const signature = JSON.stringify({ ...filter, sort: 'newest', query });
  useEffect(() => {
    let current = true;
    const wait = setTimeout(() => {
      void opportunityTotalsAction(JSON.parse(signature)).then((r) => {
        if (current && r.ok) setTotals(r.data);
      });
      void forecastAction().then((r) => {
        if (current && r.ok) setMonths(r.data);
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

  const shown = new Set(list.rows.filter((r) => r.status === 'open').map((r) => r.id));
  const live = new Set([...ticked].filter((id) => shown.has(id)));
  const toggle = (id: string) => setTicked((t) => { const n = new Set(t); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const allTicked = shown.size > 0 && [...shown].every((id) => live.has(id));
  const inUse = oppFiltersInUse(filter);
  const activeView = useMemo(() => VIEWS.find((v) => Object.entries({ ...EMPTY_OPP_FILTER, ...v.set }).every(([k, val]) => filter[k as keyof OppFilter] === val) && filter.query === '' && filter.pipelineId === '' && filter.stageId === '')?.id ?? '', [filter]);
  const applyView = (id: string) => {
    const v = VIEWS.find((x) => x.id === id);
    if (v === undefined) return;
    setFilter({ ...EMPTY_OPP_FILTER, sort: filter.sort, query: filter.query, pipelineId: filter.pipelineId, ...v.set });
    setPicked((x) => ({ pipelineId: x.pipelineId ?? null, sort: x.sort ?? null }));
  };
  const clear = () => {
    setFilter({ ...EMPTY_OPP_FILTER, sort: filter.sort });
    setPicked((x) => ({ sort: x.sort ?? null }));
  };

  const DealActions = ({ r }: { r: OppRow }) => {
    if (r.status === 'won') return null;
    if (r.status === 'lost') {
      return (
        <span className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-normal text-fg-muted">{r.lossReason}</span>
          {can.close ? (
            <RowActions
              subject={r.name}
              actions={[{ id: 'reopen', label: 'Reopen', icon: RotateCcw, pinned: true, onSelect: () => void step(reopenOpportunityAction({ id: r.id }), `${r.name} is open again.`) }]}
            />
          ) : null}
        </span>
      );
    }
    return (
      <RowActions
        subject={r.name}
        actions={[
          ...(can.update ? [{ id: 'move', label: 'Move', icon: ArrowRightLeft, pinned: true, onSelect: () => setMoving(r) }] : []),
          { id: 'follow', label: 'Follow up', icon: CalendarClock, pinned: true, onSelect: () => setFollowing(r) },
          ...(can.close && r.quoteConverted
            ? [{ id: 'won', label: 'Mark won', icon: Trophy, pinned: true, primary: true, onSelect: () => void step(markWonAction({ id: r.id }), `${r.name} is won.`) }]
            : []),
          ...(can.update ? [{ id: 'edit', label: 'Edit', icon: Pencil, onSelect: () => setEditing(r) }] : []),
          ...(can.update && can.quote && r.quoteNumber === null && r.lines > 0
            ? [{ id: 'quote', label: 'Raise a quote', icon: FilePlus2, onSelect: () => void step(raiseQuoteAction({ id: r.id }), 'The quote was raised.') }]
            : []),
          ...(can.close ? [{ id: 'lost', label: 'Mark lost', icon: XCircle, danger: true, onSelect: () => setLosing(r) }] : []),
        ]}
      />
    );
  };

  const columns: Column<OppRow>[] = [
    {
      id: 'deal',
      header: 'Deal',
      card: 'title',
      sort: { asc: 'name', desc: 'name_desc' },
      cell: (r) => (
        <>
          <span className="block font-semibold text-fg-strong">{r.name}</span>
          <Link href={`/admin/customers/${r.customerId}`} className="block text-xs font-normal text-fg-muted underline-offset-2 hover:underline">{r.customerName}</Link>
        </>
      ),
    },
    {
      id: 'step',
      header: 'Step',
      width: 'w-[13%]',
      card: 'status',
      cell: (r) => (
        <span className="flex flex-wrap items-center gap-1.5">
          <Chip tone={statusTone(r.status)}>{r.status === 'open' ? r.stageName : OPP_STATUSES[r.status]}</Chip>
          {r.probability === null || r.status !== 'open' ? null : <span className="text-xs font-normal text-fg-muted">{r.probability}%</span>}
          {r.idle ? <Chip tone="amber">Gone quiet</Chip> : null}
        </span>
      ),
    },
    { id: 'value', header: 'Expected', width: 'w-[13%]', align: 'right', sort: { asc: 'value' }, cell: (r) => (r.expectedValue === null ? '' : <span className="tabular-nums">{money(r.expectedValue)}</span>) },
    { id: 'close', header: 'Closing', width: 'w-[9%]', sort: { asc: 'closing' }, cell: (r) => (r.expectedClose === null ? '' : date(r.expectedClose)) },
    {
      id: 'quote',
      header: 'Quote',
      width: 'w-[14%]',
      cell: (r) =>
        r.quoteNumber === null ? null : (
          <span className="block">
            <Link href="/admin/quotes" className="font-mono text-xs underline-offset-2 hover:underline">{r.quoteNumber}</Link>
            <span className="block text-xs font-normal text-fg-muted">{r.quoteConverted ? 'Became an order' : (r.quoteStatus ?? '')}</span>
          </span>
        ),
    },
    { id: 'owner', header: 'Owner', width: 'w-[9%]', cell: (r) => r.ownerName ?? '' },
    {
      id: 'actions',
      header: 'Actions',
      width: 'w-[16%]',
      card: 'detail',
      cell: (r) => <DealActions r={r} />,
    },
  ];

  const board = totals?.board ?? [];
  return (
    <div className="w-full space-y-5">
      <PageHeader
        title="Deals"
        intro="What you are trying to sell to customers, and how far along each one is."
        actions={can.create ? <button type="button" className={primaryClass} onClick={() => setEditing('new')}><Plus className="mr-1 inline h-4 w-4" aria-hidden /> Open a deal</button> : null}
      />
      <Message notice={notice} />
      <FigureTiles
        label="Figures for this list"
        tiles={[
          { key: 'count', title: 'Deals', body: <span className="text-2xl font-bold tabular-nums">{totals === null ? '' : whole(totals.count)}</span> },
          { key: 'value', title: 'Expected value', body: <span className="text-2xl font-bold tabular-nums">{totals === null ? '' : money(totals.value)}</span> },
          { key: 'idle', title: 'Gone quiet', pressLabel: 'Show the deals that have gone quiet', onPress: () => applyView('idle'), ...(totals !== null && totals.idle > 0 ? { tone: 'attention' as const } : {}), body: <span className="text-2xl font-bold tabular-nums">{totals === null ? '' : whole(totals.idle)}</span> },
        ]}
      />
      {board.length === 0 ? null : (
        <FigureTiles
          label="Deals in each step"
          tiles={board.map((b) => ({
            key: b.id,
            title: b.name,
            pressLabel: `Show the deals in ${b.name}`,
            onPress: () => {
              setPicked((x) => ({ ...x, stageId: { id: b.id, label: b.name } }));
              patch({ stageId: b.id, status: b.kind === 'open' ? 'open' : (b.kind as 'won' | 'lost') });
            },
            body: (
              <>
                <span className="text-2xl font-bold tabular-nums">{whole(b.deals)}</span>
                <span className="block text-xs text-fg-muted tabular-nums">{money(b.value)}</span>
              </>
            ),
          }))}
        />
      )}
      {months === null || months.length === 0 ? null : (
        <section className={`${cardClass} space-y-2`} aria-label="Forecast by month">
          <h2 className="text-base font-bold text-fg-strong">Expected to close, by month</h2>
          <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {months.slice(0, 8).map((m) => (
              <li key={m.month} className="rounded-lg border border-line px-3 py-2 text-sm">
                <span className="block font-semibold">{m.month}</span>
                <span className="block tabular-nums">{money(m.value)} <span className="text-xs text-fg-muted">in {whole(m.deals)} {m.deals === 1 ? 'deal' : 'deals'}</span></span>
                {m.weighted > 0 ? <span className="block text-xs text-fg-muted tabular-nums">{money(m.weighted)} by the chances of their steps</span> : null}
              </li>
            ))}
          </ul>
        </section>
      )}
      <QuickViews views={VIEWS} active={activeView} onPick={applyView} />
      <FilterPanel
        search={filter.query}
        onSearch={(q) => patch({ query: q })}
        searchPlaceholder="Deal or customer name"
        inUse={inUse}
        onClear={clear}
        main={
          <>
            <ChoicePicker label="Pipeline" source="crm-pipelines" choice={picked.pipelineId ?? null} onChoice={(c) => { setPicked((x) => ({ ...x, pipelineId: c, stageId: null })); patch({ pipelineId: c?.id ?? '', stageId: '' }); }} placeholder="Default pipeline" clearable />
            <ChoicePicker key={filter.pipelineId} label="Step" source="crm-stages" filters={filter.pipelineId === '' ? {} : { pipeline: filter.pipelineId }} choice={picked.stageId ?? null} onChoice={(c) => { setPicked((x) => ({ ...x, stageId: c })); patch({ stageId: c?.id ?? '' }); }} placeholder="Any step" clearable />
            <ChoicePicker label="Owner" source="crm-opp-owners" choice={picked.owner ?? (filter.owner === '' ? null : { id: filter.owner, label: filter.owner === 'me' ? 'Mine' : 'Nobody has taken it' })} onChoice={(c) => { setPicked((x) => ({ ...x, owner: c })); patch({ owner: (c?.id ?? '') as OppFilter['owner'] }); }} placeholder="Anyone" clearable />
            <ChoicePicker label="Sort" source="crm-opp-sorts" choice={{ id: filter.sort, label: OPP_SORTS[filter.sort] }} onChoice={(c) => patch({ sort: (c?.id ?? 'newest') as OppSort })} clearable={false} />
          </>
        }
      />
      {list.phase === 'error' ? <Tell kind="error" title={list.error} actions={[{ label: 'Try again', onSelect: list.retry }]} /> : null}
      <BulkBar count={live.size} noun="deal" error={null} result={null} onClear={() => setTicked(new Set())}>
        {can.update ? (
          <>
            <button type="button" className={buttonClass} onClick={() => void step(assignOpportunitiesAction({ ids: [...live], take: true }), 'The deals are yours now.').then(() => setTicked(new Set()))}>Take them</button>
            <button type="button" className={buttonClass} onClick={() => void step(assignOpportunitiesAction({ ids: [...live], take: false }), 'The deals are free for anyone to take.').then(() => setTicked(new Set()))}>Leave with nobody</button>
          </>
        ) : null}
      </BulkBar>
      <DataList
        label="Deals"
        rows={list.rows}
        rowKey={(r) => r.id}
        rowTestId="deal-row"
        columns={columns}
        selection={can.update ? { ids: live, onToggle: toggle, onToggleAll: () => setTicked(allTicked ? new Set() : new Set(shown)) } : undefined}
        selectLabel={(r) => `Select ${r.name}`}
        sort={filter.sort}
        onSort={(key) => patch({ sort: key as OppSort })}
        loading={list.phase === 'loading'}
        empty={query === '' && inUse === 0 ? 'No open deals yet. Open one, or make a lead a customer.' : 'No deal matches that.'}
        onMore={list.cursor === null ? undefined : list.loadMore}
        moreBusy={list.phase === 'more'}
        rowTone={(r) => (r.idle ? 'attention' : undefined)}
      />
      {editing === null ? null : <DealForm deal={editing === 'new' ? null : editing} sources={first.data.sources} onClose={() => setEditing(null)} onSaved={(t) => { setEditing(null); changed(t); }} />}
      {moving === null ? null : <MoveDialog deal={moving} onClose={() => setMoving(null)} onDone={(t) => { setMoving(null); changed(t); }} />}
      {following === null ? null : <ActivityDialog activity={null} link={{ opportunityId: following.id, customerId: following.customerId, customerName: following.customerName, label: `the deal ${following.name}` }} wide={false} onClose={() => setFollowing(null)} onSaved={(t) => { setFollowing(null); changed(t); }} />}
      {losing === null ? null : <LostDialog deal={losing} onClose={() => setLosing(null)} onDone={(t) => { setLosing(null); changed(t); }} />}
    </div>
  );
}

interface LineDraft {
  key: string;
  product: Choice | null;
  unit: Choice | null;
  quantity: string;
}

function DealForm({ deal, sources, onClose, onSaved }: { deal: OppRow | null; sources: { id: string; name: string }[]; onClose: () => void; onSaved: (text: string) => void }) {
  const uid = useId();
  const [customer, setCustomer] = useState<Choice | null>(deal === null ? null : { id: deal.customerId, label: deal.customerName });
  const [name, setName] = useState(deal?.name ?? '');
  const [pipeline, setPipeline] = useState<Choice | null>(null);
  const [value, setValue] = useState(deal?.expectedValue == null ? '' : String(deal.expectedValue));
  const [close, setClose] = useState(deal?.expectedClose ?? '');
  const [source, setSource] = useState<Choice | null>(deal?.sourceId == null ? null : { id: deal.sourceId, label: deal.sourceName ?? '' });
  const [competitor, setCompetitor] = useState(deal?.competitor ?? '');
  const [notes, setNotes] = useState(deal?.notes ?? '');
  const [take, setTake] = useState(false);
  const [lines, setLines] = useState<LineDraft[]>([]);
  const [loaded, setLoaded] = useState(deal === null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (deal === null) return;
    let current = true;
    void attempt(opportunityLinesAction(deal.id)).then((r) => {
      if (!current) return;
      if (r.ok) setLines(r.data.map((l) => ({ key: l.productId, product: { id: l.productId, label: l.productName }, unit: l.unitId === null ? null : { id: l.unitId, label: l.unit }, quantity: String(l.quantity) })));
      setLoaded(true);
    });
    return () => {
      current = false;
    };
  }, [deal]);

  const setLine = (key: string, p: Partial<LineDraft>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...p } : l)));
  const save = async () => {
    setBusy(true);
    setError(null);
    const body = { customerId: customer?.id ?? '', name, pipelineId: pipeline?.id ?? '', expectedValue: value, expectedClose: close, sourceId: source?.id ?? '', competitor, notes, lines: lines.map((l) => ({ productId: l.product?.id ?? '', unitId: l.unit?.id ?? '', quantity: l.quantity })) };
    const r = await attempt(deal === null ? createOpportunityAction({ ...body, takeIt: take }) : updateOpportunityAction({ ...body, id: deal.id, expectedVersion: deal.version }));
    setBusy(false);
    if (r.ok) onSaved(deal === null ? `${name} was opened.` : `${name} was saved.`);
    else setError(r.error);
  };
  return (
    <Modal title={deal === null ? 'Open a deal' : `Edit ${deal.name}`} onClose={onClose} extraWide>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <Tell kind="error" title={error} />
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {deal === null ? <ChoicePicker label="Customer" source="trade-customers" choice={customer} onChoice={setCustomer} placeholder="Find the customer" clearable={false} /> : <Field id={`${uid}-cust`} label="Customer"><p id={`${uid}-cust`} className="min-h-10 py-2 text-sm">{deal.customerName}</p></Field>}
          <Field id={`${uid}-name`} label="Deal name"><input id={`${uid}-name`} className={fieldClass} value={name} onChange={(e) => setName(e.target.value)} maxLength={160} autoComplete="off" /></Field>
          {deal === null ? <ChoicePicker label="Pipeline" source="crm-pipelines" choice={pipeline} onChoice={setPipeline} placeholder="The default pipeline" clearable /> : <Field id={`${uid}-pl`} label="Pipeline"><p id={`${uid}-pl`} className="min-h-10 py-2 text-sm">{deal.pipelineName}</p></Field>}
          <ChoicePicker label="Source" source="crm-lead-sources" choice={source} onChoice={setSource} placeholder={sources.length === 0 ? 'No sources yet' : 'Where did it come from'} clearable />
          <Field id={`${uid}-val`} label="Expected value"><input id={`${uid}-val`} className={fieldClass} value={value} onChange={(e) => setValue(e.target.value)} inputMode="decimal" maxLength={20} autoComplete="off" /></Field>
          <Field id={`${uid}-close`} label="Expected to close"><input id={`${uid}-close`} className={fieldClass} type="date" value={close} onChange={(e) => setClose(e.target.value)} /></Field>
          <Field id={`${uid}-comp`} label="Competitor"><input id={`${uid}-comp`} className={fieldClass} value={competitor} onChange={(e) => setCompetitor(e.target.value)} maxLength={120} autoComplete="off" /></Field>
          <Field id={`${uid}-notes`} label="Notes"><input id={`${uid}-notes`} className={fieldClass} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={1000} autoComplete="off" /></Field>
        </div>
        <section aria-label="Products in this deal" className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-fg-strong">Products</h3>
            <button type="button" className={buttonClass} disabled={!loaded} onClick={() => setLines((ls) => [...ls, { key: `n${String(Date.now())}${String(ls.length)}`, product: null, unit: null, quantity: '1' }])}><Plus className="mr-1 inline h-4 w-4" aria-hidden /> Add a product</button>
          </div>
          {lines.length === 0 ? <p className="text-sm text-fg-muted">No products yet. A quote can be raised once there is at least one.</p> : null}
          <ul className="space-y-2">
            {lines.map((l) => (
              <li key={l.key} className="grid items-end gap-2 sm:grid-cols-[2fr_1fr_8rem_auto]">
                <ChoicePicker label="Product" source="crm-products" choice={l.product} onChoice={(c) => setLine(l.key, { product: c, unit: null })} placeholder="Search products by name or code…" clearable={false} />
                {l.product === null ? <Field id={`${l.key}-u`} label="Unit"><p id={`${l.key}-u`} className="min-h-10 py-2 text-sm text-fg-muted">Choose a product first</p></Field> : <ChoicePicker key={l.product.id} label="Unit" source="product-units" filters={{ product: l.product.id }} choice={l.unit} onChoice={(c) => setLine(l.key, { unit: c })} placeholder="Its own unit" clearable />}
                <Field id={`${l.key}-q`} label="Quantity"><input id={`${l.key}-q`} className={`${fieldClass} text-right tabular-nums`} value={l.quantity} onChange={(e) => setLine(l.key, { quantity: e.target.value })} inputMode="decimal" maxLength={14} autoComplete="off" /></Field>
                <button type="button" className={buttonClass} aria-label="Remove this product" onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}><Trash2 className="h-4 w-4" aria-hidden /></button>
              </li>
            ))}
          </ul>
        </section>
        {deal === null ? <label className="flex min-h-10 items-center gap-2 text-sm"><input type="checkbox" checked={take} onChange={(e) => setTake(e.target.checked)} /> I will work on this deal</label> : null}
        <div className="flex flex-wrap gap-2">
          <button type="submit" className={primaryClass} disabled={busy || !loaded}>{busy ? 'Saving…' : 'Save'}</button>
          <button type="button" className={buttonClass} onClick={onClose} disabled={busy}>Cancel</button>
        </div>
      </form>
    </Modal>
  );
}

function MoveDialog({ deal, onClose, onDone }: { deal: OppRow; onClose: () => void; onDone: (text: string) => void }) {
  const [stage, setStage] = useState<Choice | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal title={`Move ${deal.name}`} onClose={onClose}>
      <div className="space-y-3">
        <Tell kind="error" title={error} />
        <p className="text-sm text-fg-muted">Now in {deal.stageName}.</p>
        <ChoicePicker label="Move to" source="crm-stages" filters={{ pipeline: deal.pipelineId }} choice={stage} onChoice={setStage} placeholder="Choose a step" clearable={false} />
        <div className="flex flex-wrap gap-2">
          <button type="button" className={primaryClass} disabled={busy || stage === null} onClick={() => void (async () => { setBusy(true); setError(null); const r = await attempt(moveOpportunityAction({ id: deal.id, stageId: stage?.id ?? '' })); setBusy(false); if (r.ok) onDone(`${deal.name} moved to ${stage?.label ?? ''}.`); else setError(r.error); })()}>{busy ? 'Moving…' : 'Move'}</button>
          <button type="button" className={buttonClass} onClick={onClose} disabled={busy}>Cancel</button>
        </div>
      </div>
    </Modal>
  );
}

function LostDialog({ deal, onClose, onDone }: { deal: OppRow; onClose: () => void; onDone: (text: string) => void }) {
  const uid = useId();
  const [reason, setReason] = useState<Choice | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal title={`${deal.name} was lost`} onClose={onClose}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void (async () => { setBusy(true); setError(null); const r = await attempt(markLostAction({ id: deal.id, reasonId: reason?.id ?? '', note })); setBusy(false); if (r.ok) onDone(`${deal.name} is marked lost.`); else setError(r.error); })(); }}>
        <Tell kind="error" title={error} />
        <ChoicePicker label="Why" source="crm-loss-reasons" choice={reason} onChoice={setReason} placeholder="Choose the reason" clearable={false} />
        <Field id={`${uid}-note`} label="Anything to add"><input id={`${uid}-note`} className={fieldClass} value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} autoComplete="off" /></Field>
        <div className="flex flex-wrap gap-2">
          <button type="submit" className={primaryClass} disabled={busy}>{busy ? 'Saving…' : 'Mark lost'}</button>
          <button type="button" className={buttonClass} onClick={onClose} disabled={busy}>Cancel</button>
        </div>
      </form>
    </Modal>
  );
}
