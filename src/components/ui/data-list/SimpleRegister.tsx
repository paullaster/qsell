'use client';

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Tell } from '@/components/feedback/Tell';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { usePagedList, type PageResult } from '@/components/ui/usePagedList';
import { DataList, type Column } from './DataList';
import { ExportLinks, FigureTiles, FilterPanel, QuickViews } from './ListParts';
import { defaultSortOf, emptyRegisterFilter, registerNarrowedBy, registerQuery, registerUnfiltered, type RegisterFilter, type RegisterSpec } from '@/lib/list-register';
import type { Choice } from '@/lib/payment-options';

type Tile = Parameters<typeof FigureTiles>[0]['tiles'][number];
type Answer<T> = { ok: true; data: T } | { ok: false; error: string };

/** A one-tap view: the state and the extra choice it sets. */
export interface RegisterView {
  id: string;
  label: string;
  set: Partial<Pick<RegisterFilter, 'state' | 'kind'>>;
}

/**
 * The shared shape of a simple register (branches, dimensions, a dimension's values): figures over everything the filter matches, one-tap
 * views, find and narrow, the list itself on the shared `DataList`, and downloads of exactly what is on screen. A screen gives the columns,
 * the words and the two server calls; the filter, paging, figures and links are the same everywhere.
 */
export function SimpleRegister<Row extends { id: string }, Totals>({
  label,
  spec,
  sources,
  first,
  load,
  loadTotals,
  tiles,
  views,
  columns,
  href,
  exportBase,
  searchPlaceholder,
  empty,
  rowTone,
  header,
}: {
  /** What the list is, for screen readers ("Branches"). */
  label: string;
  spec: RegisterSpec;
  /** The prefix of the register's pickers (`branch` for `branch-sorts`, `branch-states` and `branch-kinds`). */
  sources: string;
  first: { rows: Row[]; nextCursor: string | null };
  load: (input: RegisterFilter & { cursor: string | null }) => Promise<PageResult<Row>>;
  loadTotals: (filter: RegisterFilter) => Promise<Answer<Totals>>;
  tiles: (totals: Totals | null, show: (view: string) => void) => readonly Tile[];
  views: readonly RegisterView[];
  /** The columns, given a way to read the list again after a step changed a row. */
  columns: (control: { reload: () => void; reloadTotals: () => void }) => readonly Column<Row>[];
  href?: (row: Row) => string | null;
  /** Where the downloads come from; leave out when the person may not download. */
  exportBase?: string;
  searchPlaceholder: string;
  empty: { none: string; narrowed: string };
  rowTone?: (row: Row) => 'attention' | undefined;
  /** The title and the steps above the figures (the "New" link). */
  header: (downloads: ReactNode) => ReactNode;
}) {
  const [filter, setFilter] = useState<RegisterFilter>(() => emptyRegisterFilter(spec));
  const [picked, setPicked] = useState<Record<string, Choice | null>>({});
  const [totals, setTotals] = useState<Totals | null>(null);
  const [totalsFailed, setTotalsFailed] = useState(false);
  const [stamp, setStamp] = useState(0);

  const patch = (p: Partial<RegisterFilter>) => setFilter((f) => ({ ...f, ...p }));
  const pick = (key: 'state' | 'kind' | 'sort', c: Choice | null) => {
    setPicked((x) => ({ ...x, [key]: c }));
    patch({ [key]: c?.id ?? (key === 'sort' ? defaultSortOf(spec) : '') });
  };

  const list = usePagedList<Row, RegisterFilter>({
    load: (f, cursor) => load({ ...f, cursor }),
    filters: { ...filter, query: filter.query.trim() },
    initialPage: { ok: true, data: first },
  });

  // The screen was drawn again with fresh data (a window over it saved something): read the list and the figures again.
  const firstSeen = useRef(first);
  const { reload } = list;
  useEffect(() => {
    if (firstSeen.current === first) return;
    firstSeen.current = first;
    reload();
    setStamp((n) => n + 1);
  }, [first, reload]);

  // The figures are over everything the filter matches, and do not depend on the order.
  const signature = JSON.stringify({ ...filter, sort: defaultSortOf(spec), query: filter.query.trim() });
  useEffect(() => {
    let current = true;
    const wait = setTimeout(() => {
      void loadTotals(JSON.parse(signature) as RegisterFilter).then((r) => {
        if (!current) return;
        setTotalsFailed(!r.ok);
        if (r.ok) setTotals(r.data);
      });
    }, 250);
    return () => {
      current = false;
      clearTimeout(wait);
    };
    // loadTotals is a server action: a new function each render would refetch forever.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature, stamp]);

  const narrowed = registerNarrowedBy(filter);
  const activeView = useMemo(
    () =>
      views.find((v) => v.id !== 'all' && Object.entries(v.set).every(([k, val]) => filter[k as 'state' | 'kind'] === val) && narrowed === Object.keys(v.set).length)?.id ??
      (narrowed === 0 ? 'all' : ''),
    [filter, narrowed, views],
  );
  const applyView = (id: string) => {
    const view = views.find((v) => v.id === id);
    if (view === undefined) return;
    setFilter({ ...emptyRegisterFilter(spec), sort: filter.sort, ...view.set });
    setPicked((x) => ({ sort: x.sort ?? null }));
  };
  const clear = () => {
    setFilter({ ...emptyRegisterFilter(spec), sort: filter.sort });
    setPicked((x) => ({ sort: x.sort ?? null }));
  };

  const cols = columns({
    reload: () => list.reload(),
    reloadTotals: () => setStamp((n) => n + 1),
  });
  const wordOf = (group: 'states' | 'kinds', id: string): Choice | null => (id === '' ? null : { id, label: spec[group][id] ?? id });

  return (
    <div className="w-full space-y-5">
      {header(
        exportBase === undefined ? null : <ExportLinks base={exportBase} query={registerQuery({ ...filter, query: filter.query.trim() }, spec)} testId={`${sources}-download`} />,
      )}
      <FigureTiles label="Figures for this list" tiles={tiles(totals, applyView)} />
      {totalsFailed ? <Tell kind="error" title="The figures above could not be worked out. The list below is not affected." /> : null}
      <QuickViews views={views} active={activeView} onPick={applyView} />
      <FilterPanel
        search={filter.query}
        onSearch={(query) => patch({ query })}
        searchPlaceholder={searchPlaceholder}
        inUse={narrowed}
        onClear={clear}
        main={
          <>
            <ChoicePicker label="State" source={`${sources}-states`} choice={picked.state ?? wordOf('states', filter.state)} onChoice={(c) => pick('state', c)} placeholder="Any state" clearable />
            <ChoicePicker label="Kind" source={`${sources}-kinds`} choice={picked.kind ?? wordOf('kinds', filter.kind)} onChoice={(c) => pick('kind', c)} placeholder="Any kind" clearable />
            <ChoicePicker label="Sort" source={`${sources}-sorts`} choice={picked.sort ?? { id: filter.sort, label: spec.sorts[filter.sort] ?? filter.sort }} onChoice={(c) => pick('sort', c)} clearable={false} />
          </>
        }
      />
      {list.phase === 'error' ? <Tell kind="error" title={list.error} actions={[{ label: 'Try again', onSelect: list.retry }]} /> : null}
      <DataList
        label={label}
        rows={list.rows}
        rowKey={(r) => r.id}
        columns={cols}
        {...(href === undefined ? {} : { href })}
        sort={filter.sort}
        onSort={(key) => pick('sort', { id: key, label: spec.sorts[key] ?? key })}
        loading={list.phase === 'loading'}
        empty={registerUnfiltered(filter) ? empty.none : empty.narrowed}
        onMore={list.cursor === null ? undefined : list.loadMore}
        moreBusy={list.phase === 'more'}
        {...(rowTone === undefined ? {} : { rowTone })}
      />
    </div>
  );
}
