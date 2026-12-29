'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { buttonClass } from '@/components/ui/screen-kit';
import { useMediaQuery } from '@/components/ui/useMediaQuery';

/**
 * The one list every screen of the application uses: a table on a wide screen and a list of cards on a small one, from the same columns, so
 * the two never disagree. A screen describes its columns once; this draws them, with the row's link, the tick for steps on several rows,
 * sortable headers, and the loading, empty and "show more" states.
 */
export type CardPlace = 'title' | 'subtitle' | 'end' | 'status' | 'detail' | 'hidden';

export interface Column<Row> {
  id: string;
  /** The column's head, and the label of its value in a card. */
  header: string;
  cell: (row: Row) => ReactNode;
  /** Right-aligned (amounts, quantities). */
  align?: 'left' | 'right';
  /** A width for the table (a Tailwind class such as `w-32`). The first column takes what is left. */
  width?: string;
  /** Where the value goes in a card: the first line, under it, the top right, a row of marks, or a labelled detail (the default). */
  card?: CardPlace;
  /** The sorts a click on the head asks for: `asc` first, `desc` on the next click. A column with only `asc` sorts one way. */
  sort?: { asc: string; desc?: string };
}

export interface Selection {
  ids: ReadonlySet<string>;
  onToggle: (id: string) => void;
  onToggleAll: () => void;
}

/** The width from which the table replaces the cards. */
const FROM = {
  lg: '(min-width: 1024px)',
  xl: '(min-width: 1280px)',
  '2xl': '(min-width: 1536px)',
} as const;

type SortState = 'ascending' | 'descending' | 'none';
const sortStateOf = (
  c: { sort?: { asc: string; desc?: string } },
  sort: string | undefined,
): SortState => {
  if (c.sort === undefined || sort === undefined) return 'none';
  if (sort === c.sort.asc) return 'ascending';
  return sort === c.sort.desc ? 'descending' : 'none';
};
const rowTint = (ticked: boolean, attention: boolean, table: boolean): string => {
  if (ticked) return table ? 'bg-indigo-500/5' : 'border-indigo-500/40 bg-indigo-500/5';
  if (attention) return table ? 'bg-red-500/5' : 'border-red-500/30 bg-red-500/5';
  return table ? 'hover:bg-hover' : 'border-line bg-surface-raised hover:bg-hover';
};

const blank = (node: ReactNode): boolean =>
  node === null || node === undefined || node === false || node === '';

const head =
  'border-b border-line bg-surface-sunken px-3 py-2.5 text-left text-xs font-bold tracking-wider text-fg-subtle uppercase';
const cellClass = 'border-b border-line px-3 py-3 align-middle';
const tick = 'size-5 cursor-pointer align-middle';

export function DataList<Row>({
  label,
  rows,
  rowKey,
  columns,
  href,
  selection,
  selectLabel,
  sort,
  onSort,
  loading = false,
  empty,
  onMore,
  moreBusy = false,
  from = 'xl',
  rowTone,
  rowTestId,
}: {
  /** What the list is, for screen readers ("Purchase orders"). */
  label: string;
  rows: readonly Row[];
  rowKey: (row: Row) => string;
  columns: readonly Column<Row>[];
  /** Where a row goes when it is opened. The row's title is the link; the whole row answers a click. */
  href?: (row: Row) => string | null;
  selection?: Selection;
  /** The words a screen reader says for a row's tick ("Select order PO-12"). */
  selectLabel?: (row: Row) => string;
  /** The sort now in force (a key from a column's `sort`), and what to do when a head is clicked. */
  sort?: string;
  onSort?: (key: string) => void;
  loading?: boolean;
  /** Shown when there are no rows and nothing is loading. */
  empty: ReactNode;
  /** Present when there is a next page. */
  onMore?: (() => void) | undefined;
  moreBusy?: boolean;
  /** The width from which the table replaces the cards. */
  from?: 'lg' | 'xl' | '2xl';
  /** A row that needs attention gets a tint. */
  rowTone?: (row: Row) => 'attention' | undefined;
  /** A test id for every row (a table row or a card), for tests that count rows. */
  rowTestId?: string;
}) {
  // Only one of the two layouts is drawn, so a row exists once on the page (for a screen reader, for a test and for the cost of drawing).
  const wide = useMediaQuery(FROM[from], true);
  const title = columns.find((c) => c.card === 'title') ?? columns[0];
  const place = (p: CardPlace) => columns.filter((c) => (c.card ?? 'detail') === p && c !== title);
  const allTicked =
    selection !== undefined && rows.length > 0 && rows.every((r) => selection.ids.has(rowKey(r)));

  const sortHead = (c: Column<Row>) => {
    if (c.sort === undefined || onSort === undefined) return c.header;
    const next = sort === c.sort.asc && c.sort.desc !== undefined ? c.sort.desc : c.sort.asc;
    const state = sortStateOf(c, sort);
    return (
      <button
        type="button"
        className={`inline-flex cursor-pointer items-center gap-1 font-bold tracking-wider uppercase hover:text-fg-strong ${c.align === 'right' ? 'flex-row-reverse' : ''}`}
        onClick={() => onSort(next)}
        aria-label={`Sort by ${c.header.toLowerCase()}`}
        data-sort-state={state}
      >
        {c.header}
        {state === 'ascending' ? <ArrowUp className="size-3.5" aria-hidden /> : null}
        {state === 'descending' ? <ArrowDown className="size-3.5" aria-hidden /> : null}
      </button>
    );
  };

  if (rows.length === 0) {
    return loading ? (
      <div
        aria-busy="true"
        aria-label={`Loading ${label.toLowerCase()}`}
        className="space-y-2"
        data-testid="data-list-loading"
      >
        {[0, 1, 2].map((n) => (
          <div
            key={n}
            className="h-14 animate-pulse rounded-xl border border-line bg-surface-sunken"
          />
        ))}
      </div>
    ) : (
      <div
        className="rounded-xl border border-dashed border-line p-6 text-center text-sm text-fg-muted"
        data-testid="data-list-empty"
      >
        {empty}
      </div>
    );
  }

  return (
    <div className="space-y-3" data-testid="data-list">
      {wide ? (
        <div className="overflow-hidden rounded-xl border border-line bg-surface">
          <table
            className="w-full table-fixed border-separate border-spacing-0 text-sm"
            aria-label={label}
          >
            <thead>
              <tr>
                {selection === undefined ? null : (
                  <th scope="col" className={`${head} w-12`}>
                    <input
                      type="checkbox"
                      className={tick}
                      aria-label={`Select every row of ${label.toLowerCase()} on this page`}
                      checked={allTicked}
                      onChange={selection.onToggleAll}
                    />
                  </th>
                )}
                {columns.map((c) => (
                  <th
                    key={c.id}
                    scope="col"
                    aria-sort={c.sort === undefined ? undefined : sortStateOf(c, sort)}
                    className={`${head} ${c.width ?? ''} ${c.align === 'right' ? 'text-right' : ''}`}
                  >
                    {sortHead(c)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const key = rowKey(r);
                const to = href?.(r) ?? null;
                const ticked = selection?.ids.has(key) === true;
                return (
                  <tr
                    key={key}
                    data-row={key}
                    {...(rowTestId === undefined ? {} : { 'data-testid': rowTestId })}
                    className={`relative ${rowTint(ticked, rowTone?.(r) === 'attention', true)}`}
                  >
                    {selection === undefined ? null : (
                      <td className={`${cellClass} relative z-10`}>
                        <input
                          type="checkbox"
                          className={tick}
                          aria-label={selectLabel?.(r) ?? 'Select this row'}
                          checked={ticked}
                          onChange={() => selection.onToggle(key)}
                        />
                      </td>
                    )}
                    {columns.map((c, i) => (
                      <td
                        key={c.id}
                        className={`${cellClass} min-w-0 break-words ${c.align === 'right' ? 'text-right' : ''}`}
                      >
                        {i === 0 && to !== null ? (
                          <Link
                            href={to}
                            className="font-bold text-fg-strong underline-offset-2 after:absolute after:inset-0 hover:underline"
                          >
                            {c.cell(r)}
                          </Link>
                        ) : (
                          c.cell(r)
                        )}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <ul className="space-y-2" aria-label={label}>
          {rows.map((r) => {
            const key = rowKey(r);
            const to = href?.(r) ?? null;
            const ticked = selection?.ids.has(key) === true;
            const end = place('end');
            const marks = place('status');
            const sub = place('subtitle');
            const details = place('detail')
              .map((c) => ({ c, node: c.cell(r) }))
              .filter((d) => !blank(d.node));
            return (
              <li
                key={key}
                data-row={key}
                {...(rowTestId === undefined ? {} : { 'data-testid': rowTestId })}
                className="flex items-start gap-2"
              >
                {selection === undefined ? null : (
                  <label className="flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-xl border border-line bg-surface-raised">
                    <input
                      type="checkbox"
                      className="size-5 cursor-pointer"
                      aria-label={selectLabel?.(r) ?? 'Select this row'}
                      checked={ticked}
                      onChange={() => selection.onToggle(key)}
                    />
                  </label>
                )}
                <div
                  className={`relative min-w-0 flex-1 rounded-xl border p-3 ${rowTint(ticked, rowTone?.(r) === 'attention', false)}`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      {title !== undefined && to === null ? (
                        <div className="font-bold break-words text-fg-strong">{title.cell(r)}</div>
                      ) : null}
                      {title !== undefined && to !== null ? (
                        <Link
                          href={to}
                          className="font-bold break-words text-fg-strong after:absolute after:inset-0"
                        >
                          {title.cell(r)}
                        </Link>
                      ) : null}
                      {sub.map((c) =>
                        blank(c.cell(r)) ? null : (
                          <div key={c.id} className="text-sm break-words text-fg">
                            {c.cell(r)}
                          </div>
                        ),
                      )}
                    </div>
                    <div className="shrink-0 text-right">
                      {end.map((c) =>
                        blank(c.cell(r)) ? null : (
                          <div
                            key={c.id}
                            className="font-mono font-bold text-fg-strong tabular-nums"
                          >
                            {c.cell(r)}
                          </div>
                        ),
                      )}
                    </div>
                  </div>
                  {marks.every((c) => blank(c.cell(r))) ? null : (
                    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
                      {marks.map((c) =>
                        blank(c.cell(r)) ? null : <span key={c.id}>{c.cell(r)}</span>,
                      )}
                    </div>
                  )}
                  {details.length === 0 ? null : (
                    <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-2 text-xs sm:grid-cols-3">
                      {details.map(({ c, node }) => (
                        <div key={c.id} className="min-w-0">
                          <dt className="text-fg-muted">{c.header}</dt>
                          <dd className="font-medium break-words text-fg-strong">{node}</dd>
                        </div>
                      ))}
                    </dl>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {onMore === undefined ? null : (
        <button type="button" className={buttonClass} onClick={onMore} disabled={moreBusy}>
          {moreBusy ? 'Loading…' : 'Show more'}
        </button>
      )}
    </div>
  );
}
