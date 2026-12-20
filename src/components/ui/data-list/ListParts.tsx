'use client';

import { useId, useState, type ReactNode } from 'react';
import { Download, SlidersHorizontal } from 'lucide-react';
import { Chip, buttonClass, fieldClass } from '@/components/ui/screen-kit';

const TONE = {
  attention: 'text-red-700',
  warn: 'text-amber-700',
  plain: 'text-fg-strong',
} as const;

/** One-tap views of a list ("Still open", "Late"), one of which is pressed. */
export function QuickViews({
  views,
  active,
  onPick,
}: {
  views: readonly { id: string; label: string }[];
  active: string;
  onPick: (id: string) => void;
}) {
  return (
    <div role="group" aria-label="Quick views" className="flex flex-wrap gap-2">
      {views.map((v) => (
        <button
          key={v.id}
          type="button"
          aria-pressed={active === v.id}
          onClick={() => onPick(v.id)}
          className={`min-h-10 cursor-pointer rounded-full border px-4 text-sm font-semibold ${active === v.id ? 'border-indigo-600 bg-indigo-600 text-white' : 'border-line-strong bg-surface-raised text-fg hover:bg-hover'}`}
        >
          {v.label}
        </button>
      ))}
    </div>
  );
}

/**
 * The find-and-narrow panel above a list: a search box and the few choices always in view, then "More filters" for the rest, with how many are
 * in use and a way to clear them. The screen owns the filters; this only lays them out.
 */
export function FilterPanel({
  label = 'Find and narrow',
  search,
  onSearch,
  searchPlaceholder,
  main,
  more,
  inUse,
  onClear,
  compact = false,
}: {
  label?: string;
  search: string;
  onSearch: (value: string) => void;
  searchPlaceholder: string;
  /** The choices always in view (pickers), laid out beside the search box. */
  main?: ReactNode;
  /** The choices behind "More filters". */
  more?: ReactNode;
  /** How many narrowing choices are in use (not counting the search box). */
  inUse: number;
  onClear: () => void;
  /** Just the search box, with no card around it: for a list with no other choices to narrow by. */
  compact?: boolean;
}) {
  const uid = useId();
  const [open, setOpen] = useState(false);
  if (compact) {
    return (
      <div role="search" aria-label={label} className="flex w-full flex-wrap items-center gap-2 sm:w-96">
        <label htmlFor={`${uid}-q`} className="sr-only">
          Search
        </label>
        <input
          id={`${uid}-q`}
          type="search"
          className={`${fieldClass} min-w-0 flex-1`}
          placeholder={searchPlaceholder}
          autoComplete="off"
          value={search}
          onChange={(e) => onSearch(e.target.value)}
        />
        {search !== '' ? (
          <button type="button" className={buttonClass} onClick={onClear}>
            Clear
          </button>
        ) : null}
      </div>
    );
  }
  const hasActions = more !== undefined || inUse > 0 || search !== '';
  return (
    <section
      aria-label={label}
      className="space-y-3 rounded-xl border border-line bg-surface-raised p-4"
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-[minmax(0,1.6fr)_repeat(3,minmax(0,1fr))]">
        <div>
          <label htmlFor={`${uid}-q`} className="mb-1 block text-xs font-semibold text-fg">
            Search
          </label>
          <input
            id={`${uid}-q`}
            type="search"
            className={fieldClass}
            placeholder={searchPlaceholder}
            autoComplete="off"
            value={search}
            onChange={(e) => onSearch(e.target.value)}
          />
        </div>
        {main}
      </div>
      {hasActions ? (
      <div className="flex flex-wrap items-center gap-2">
        {more === undefined ? null : (
          <button
            type="button"
            className={`${buttonClass} gap-1.5`}
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
          >
            <SlidersHorizontal className="size-4" aria-hidden />
            More filters
          </button>
        )}
        {inUse > 0 ? <Chip tone="sky">{inUse} in use</Chip> : null}
        {inUse > 0 || search !== '' ? (
          <button type="button" className={buttonClass} onClick={onClear}>
            Clear all
          </button>
        ) : null}
      </div>
      ) : null}
      {open && more !== undefined ? (
        <div className="grid grid-cols-1 gap-3 border-t border-line pt-3 sm:grid-cols-2 xl:grid-cols-4">
          {more}
        </div>
      ) : null}
    </section>
  );
}

/** Download links for a list, one for each format, giving exactly what the list shows (the filter travels in the address). */
export function ExportLinks({
  base,
  query,
  formats = ['csv', 'xlsx', 'pdf'],
  testId,
}: {
  base: string;
  query: string;
  formats?: readonly ('csv' | 'xlsx' | 'pdf')[];
  testId: string;
}) {
  const words = { csv: 'CSV', xlsx: 'Excel', pdf: 'PDF' } as const;
  return (
    <div role="group" aria-label="Download this list" className="flex flex-wrap gap-2">
      {formats.map((f) => (
        <a
          key={f}
          href={`${base}?${query === '' ? '' : `${query}&`}format=${f}`}
          download
          className={`${buttonClass} gap-1.5`}
          data-testid={`${testId}-${f}`}
        >
          <Download className="size-4" aria-hidden />
          {words[f]}
        </a>
      ))}
    </div>
  );
}

/** Figures over everything a list matches (not just the page on screen), in tiles that may be pressed to narrow the list. */
export function FigureTiles({
  label,
  tiles,
}: {
  label: string;
  tiles: readonly {
    key: string;
    title: string;
    body: ReactNode;
    onPress?: () => void;
    pressLabel?: string;
    tone?: 'attention' | 'warn';
  }[];
}) {
  return (
    <dl aria-label={label} className="grid grid-cols-2 gap-3 xl:grid-cols-4">
      {tiles.map((t) => {
        const inner = (
          <>
            <dt className="text-xs font-semibold text-fg-muted">{t.title}</dt>
            <dd className={`mt-1 ${TONE[t.tone ?? 'plain']}`}>{t.body}</dd>
          </>
        );
        return t.onPress === undefined ? (
          <div key={t.key} className="rounded-xl border border-line bg-surface-raised p-4">
            {inner}
          </div>
        ) : (
          <button
            key={t.key}
            type="button"
            onClick={t.onPress}
            aria-label={t.pressLabel ?? t.title}
            className="cursor-pointer rounded-xl border border-line bg-surface-raised p-4 text-left hover:bg-hover"
          >
            {inner}
          </button>
        );
      })}
    </dl>
  );
}

/** The bar that appears when rows are ticked: how many are chosen and the steps that can be taken on them. */
export function BulkBar({
  count,
  noun,
  children,
  result,
  error,
  onClear,
}: {
  count: number;
  noun: string;
  children: ReactNode;
  result?: ReactNode;
  error?: string | null;
  onClear: () => void;
}) {
  if (count === 0 && result === undefined && (error === undefined || error === null)) return null;
  return (
    <section
      aria-label={`Steps for the chosen ${noun}s`}
      className="sticky top-2 z-20 space-y-2 rounded-xl border border-indigo-500/30 bg-surface-raised p-3 shadow-lg"
      data-testid="bulk-bar"
    >
      {count > 0 ? (
        <div className="flex flex-wrap items-center gap-2">
          <p className="mr-2 text-sm font-semibold text-fg-strong">
            {count} {count === 1 ? noun : `${noun}s`} chosen
          </p>
          {children}
          <button type="button" className={buttonClass} onClick={onClear}>
            Clear
          </button>
        </div>
      ) : null}
      {error === undefined || error === null ? null : (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      )}
      {result}
      {count === 0 && result !== undefined ? (
        <button type="button" className={buttonClass} onClick={onClear}>
          Close
        </button>
      ) : null}
    </section>
  );
}
