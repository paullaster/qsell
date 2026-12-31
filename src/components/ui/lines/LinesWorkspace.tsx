'use client';

/* eslint-disable react-hooks/refs -- the handlers given to the parts of the workspace read the request counter and the edits waiting to be saved only when they are clicked, never while drawing. */

import { LiveRegion } from '@/components/feedback/LiveRegion';
import { Tell } from '@/components/feedback/Tell';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight, Upload } from 'lucide-react';
import {
  attempt,
  buttonClass,
  dangerClass,
  fieldClass,
  primaryClass,
} from '@/components/ui/screen-kit';
import { useDebouncedValue } from '@/components/ui/useDebouncedValue';
import { IMPORT_CHUNK, inChunks, parseLineRows, type ImportProblem } from '@/lib/line-import';

/**
 * Where the lines of a document are worked on, built for documents of ten thousand lines or more: the lines live on the server and come a page
 * at a time, edits are saved as they are made, a search and a page jump find any line, a pasted list or a spreadsheet is taken in chunks with a
 * report of what could not be read, and a change or a removal can reach every ticked line or every line a search finds in one go. The
 * document-specific parts (what a row looks like, what the bulk changes are, what an added item is) are passed in; the rest is shared.
 */
export interface LineBase {
  id: string;
  no: number;
}
export interface Problem {
  key: string;
  message: string;
}
export type Selector = { ids: string[] } | { query: string } | { all: true };
type Wrap<T> = { ok: true; data: T } | { ok: false; error: string };

export interface LinesApi<L extends LineBase> {
  page: (q: {
    query: string;
    offset: number;
    limit: number;
  }) => Promise<Wrap<{ rows: L[]; matching: number; count: number; total: string }>>;
  /** Saves the edited lines of the page. */
  save: (
    lines: L[],
  ) => Promise<Wrap<{ ok: true; total: string } | { ok: false; problems: Problem[] }>>;
  importRows: (
    rows: { row: number; code: string; quantity: string; price: string; unit: string }[],
  ) => Promise<
    Wrap<{
      added: number;
      problems: { row: number; code: string; message: string }[];
      total: string;
    }>
  >;
  remove: (s: Selector) => Promise<Wrap<{ removed: number; total: string }>>;
}

export interface ImportWords {
  title: string;
  help: ReactNode;
  /** After the number in "12 counted." */
  done: string;
  /** The button: "Count 12 items" is `${verb} 12 items`. */
  verb: string;
  busy: string;
  /** What a row with no quantity means: the default is 1; an empty string keeps it empty (for a limit that may be absent). */
  blankQuantity?: string;
}

export const PAGE_SIZE = 50;

const saveWords = (saved: 'idle' | 'saving' | 'saved', unsaved: boolean): string => {
  if (saved === 'saving') return ' · Saving…';
  if (saved === 'saved') return ' · All changes saved';
  return unsaved ? ' · Changes not saved yet' : '';
};
const countWords = (
  data: { count: number } | null,
  settled: string,
  matching: number,
  noun: string,
): string => {
  if (data === null) return '';
  if (settled === '')
    return `${data.count.toLocaleString('en')} ${data.count === 1 ? noun : `${noun}s`}`;
  return `${matching.toLocaleString('en')} found of ${data.count.toLocaleString('en')}`;
};
const selectorOf = (
  reach: 'page' | 'found' | 'all',
  settled: string,
  ticked: ReadonlySet<string>,
): Selector | null => {
  if (reach === 'all') return { all: true };
  if (reach === 'found' && settled !== '') return { query: settled };
  return ticked.size > 0 ? { ids: [...ticked] } : null;
};
const reachWordsOf = (
  reach: 'page' | 'found' | 'all',
  count: number,
  matching: number,
  ticked: number,
): string => {
  if (reach === 'all') return `all ${String(count)} lines`;
  if (reach === 'found') return `all ${String(matching)} lines found`;
  return `${String(ticked)} ticked ${ticked === 1 ? 'line' : 'lines'}`;
};
const rowTint = (ticked: boolean, problem: boolean, card: boolean): string => {
  if (ticked) return 'bg-indigo-500/5';
  if (problem) return card ? 'border-red-500/40 bg-red-500/5' : 'bg-red-500/5';
  return card ? 'border-line bg-surface-raised' : '';
};

export function LinesWorkspace<L extends LineBase>({
  api,
  editable,
  head,
  row,
  adders,
  bulk,
  money,
  noun = 'item',
  removable = true,
  quickSearches,
  importWords,
  refreshKey,
  onTotal,
  onFlush,
  tableFrom = 'xl',
}: {
  api: LinesApi<L>;
  editable: boolean;
  /** The table head cells (after the tick column and the number column). */
  head: ReactNode;
  /** One row's cells (after the tick and number cells): `edit` changes a field of this row, `problem` is what is wrong with it. */
  row: (line: L, edit: (patch: Partial<L>) => void, problem: string | null) => ReactNode;
  /** What is shown to add items (an item picker, quick adds). Called with a function that takes the page to the end after an add. */
  adders?: (after: () => void) => ReactNode;
  /** The changes on many lines at once, offered beside "Remove": given who they reach and how to run one. */
  bulk?: (
    reach: Selector,
    label: string,
    run: (call: Promise<Wrap<{ changed: number; skipped: number; total: string }>>) => void,
  ) => ReactNode;
  /** Formats the total the server gives. */
  money: (total: string) => string;
  noun?: string;
  /** False when lines cannot be taken out of this document (a count of what arrived): the "Take out" step is not offered. */
  removable?: boolean;
  /** One-tap searches shown under the search box, like "Short only"; each puts its query in the box. */
  quickSearches?: { label: string; query: string }[];
  /** What the paste or import dialog says when the list does something other than add items. */
  importWords?: ImportWords;
  /** Changes when the document's lines were changed from outside this workspace. */
  refreshKey?: number;
  onTotal?: (total: string) => void;
  /** Given a function that saves what is waiting to be saved and says whether all of it was kept: a screen calls it before it sends the document on. */
  onFlush?: (flush: () => Promise<boolean>) => void;
  /** The width from which lines are a table; below it they are cards. A table with many columns says '2xl'. */
  tableFrom?: 'xl' | '2xl';
}) {
  const [query, setQuery] = useState('');
  const settled = useDebouncedValue(query.trim(), 350);
  const [offset, setOffset] = useState(0);
  const [data, setData] = useState<{
    rows: L[];
    matching: number;
    count: number;
    total: string;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [edits, setEdits] = useState<Record<string, L>>({});
  const [problems, setProblems] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [reach, setReach] = useState<'page' | 'found' | 'all'>('page');
  const [note, setNote] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const latest = useRef(0);
  const editsRef = useRef(edits);
  useEffect(() => {
    editsRef.current = edits;
  });

  const load = useCallback(
    async (at: number, q: string) => {
      const mine = ++latest.current;
      setLoading(true);
      const res = await attempt(api.page({ query: q, offset: at, limit: PAGE_SIZE }));
      if (mine !== latest.current) return;
      setLoading(false);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setError(null);
      setData(res.data);
      onTotal?.(res.data.total);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [api.page],
  );
  useEffect(() => {
    // Reading a page when the page, the search or the document changes is the point of this effect.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load(offset, settled);
  }, [load, offset, settled, refreshKey]);

  // Edits are kept for the page and saved a moment after the last one; a page change or a search saves first.
  const flush = useCallback(async (): Promise<boolean> => {
    const pending = Object.values(editsRef.current);
    if (pending.length === 0) return true;
    setSaved('saving');
    const res = await attempt(api.save(pending));
    if (!res.ok) {
      setSaved('idle');
      setError(res.error);
      return false;
    }
    if (!res.data.ok) {
      setSaved('idle');
      setProblems(Object.fromEntries(res.data.problems.map((p) => [p.key, p.message])));
      return false;
    }
    setProblems({});
    setEdits({});
    setSaved('saved');
    onTotal?.(res.data.total);
    setData((d) =>
      d === null
        ? d
        : {
            ...d,
            total: (res.data as { total: string }).total,
            rows: d.rows.map((r) => editsRef.current[r.id] ?? r),
          },
    );
    return true;
  }, [api, onTotal]);
  useEffect(() => {
    onFlush?.(flush);
  }, [flush, onFlush]);
  useEffect(() => {
    if (Object.keys(edits).length === 0) return undefined;
    const timer = setTimeout(() => void flush(), 900);
    return () => clearTimeout(timer);
  }, [edits, flush]);

  const edit = (line: L, patch: Partial<L>) => {
    setSaved('idle');
    setEdits((all) => ({ ...all, [line.id]: { ...(all[line.id] ?? line), ...patch } }));
  };
  const goTo = async (at: number) => {
    if (!(await flush())) return;
    setOffset(Math.max(at, 0));
  };
  const toLast = () => {
    const count = data?.matching ?? 0;
    void goTo(Math.max(Math.floor((count - 1) / PAGE_SIZE) * PAGE_SIZE, 0));
  };

  const rows = useMemo(() => (data?.rows ?? []).map((r) => edits[r.id] ?? r), [data, edits]);
  const matching = data?.matching ?? 0;
  const pages = Math.max(Math.ceil(matching / PAGE_SIZE), 1);
  const at = Math.floor(offset / PAGE_SIZE) + 1;
  const allTicked = rows.length > 0 && rows.every((r) => ticked.has(r.id));
  const selector = selectorOf(reach, settled, ticked);
  const reachWords = reachWordsOf(reach, data?.count ?? 0, matching, ticked.size);

  const finish = async (
    call: Promise<Wrap<{ removed?: number; changed?: number; skipped?: number; total: string }>>,
    words: (r: { removed?: number; changed?: number; skipped?: number }) => string,
  ) => {
    const res = await attempt(call);
    if (!res.ok) {
      setNote(null);
      setError(res.error);
      return;
    }
    setError(null);
    setNote(words(res.data));
    setTicked(new Set());
    setReach('page');
    onTotal?.(res.data.total);
    await load(offset, settled);
  };
  const removeThem = () => {
    if (selector === null) return;
    void finish(
      api.remove(selector),
      (r) => `${String(r.removed ?? 0)} ${r.removed === 1 ? 'line' : 'lines'} taken out.`,
    );
  };

  return (
    <div className="space-y-3" data-testid="lines-workspace">
      {adders === undefined || !editable
        ? null
        : adders(() => {
            setQuery('');
            void flush().then(() => {
              setOffset(0);
              void load(0, '');
              setTimeout(toLast, 0);
            });
          })}

      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-56 flex-1">
          <label htmlFor="lines-find" className="mb-1 block text-xs font-semibold text-fg">
            Find in these lines
          </label>
          <input
            id="lines-find"
            type="search"
            className={fieldClass}
            placeholder="Item name, code or unit"
            autoComplete="off"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setOffset(0);
              setTicked(new Set());
              setReach('page');
            }}
          />
        </div>
        {quickSearches === undefined
          ? null
          : quickSearches.map((q) => (
              <button
                key={q.query}
                type="button"
                className={`${buttonClass} ${query === q.query ? 'border-indigo-500 bg-hover' : ''}`}
                aria-pressed={query === q.query}
                onClick={() => {
                  setQuery(query === q.query ? '' : q.query);
                  setOffset(0);
                  setTicked(new Set());
                  setReach('page');
                }}
              >
                {q.label}
              </button>
            ))}
        {editable ? (
          <button
            type="button"
            className={`${buttonClass} gap-1.5`}
            onClick={() => setImporting(true)}
          >
            <Upload className="size-4" aria-hidden />
            {importWords?.title ?? 'Paste or import a list'}
          </button>
        ) : null}
        <p className="pb-2 text-sm text-fg-muted" aria-live="polite">
          {countWords(data, settled, matching, noun)}
          {saveWords(saved, Object.keys(edits).length > 0)}
        </p>
      </div>

      {error === null ? null : (
        <Tell kind="error" title={error} />
      )}
      {note === null ? null : (
        <Tell kind="info" title={note} />
      )}

      {editable && (ticked.size > 0 || reach !== 'page') ? (
        <div
          className="space-y-2 rounded-xl border border-indigo-500/30 bg-surface-raised p-3"
          data-testid="lines-bulk"
          role="group"
          aria-label={`Steps for ${reachWords}`}
        >
          <div className="flex flex-wrap items-center gap-2">
            <p className="mr-1 text-sm font-semibold text-fg-strong">{reachWords} chosen</p>
            {reach === 'page' && allTicked && matching > rows.length ? (
              <button
                type="button"
                className={buttonClass}
                onClick={() => setReach(settled === '' ? 'all' : 'found')}
              >
                Choose all {matching.toLocaleString('en')} {settled === '' ? 'lines' : 'found'}
              </button>
            ) : null}
            {removable ? (
              <button type="button" className={dangerClass} onClick={removeThem}>
                Take out
              </button>
            ) : null}
            <button
              type="button"
              className={buttonClass}
              onClick={() => {
                setTicked(new Set());
                setReach('page');
              }}
            >
              Clear
            </button>
          </div>
          {selector === null || bulk === undefined
            ? null
            : bulk(
                selector,
                reachWords,
                (call) =>
                  void finish(
                    call,
                    (r) =>
                      `${String(r.changed ?? 0)} ${r.changed === 1 ? 'line' : 'lines'} changed${(r.skipped ?? 0) > 0 ? `; ${String(r.skipped)} could not take it and were left as they were` : ''}.`,
                  ),
              )}
        </div>
      ) : null}

      <div
        className={`hidden rounded-xl border border-line bg-surface ${tableFrom === '2xl' ? '2xl:block' : 'xl:block'}`}
        data-testid="lines-table"
      >
        <table
          className="w-full table-fixed border-separate border-spacing-0 text-sm"
          aria-label="Lines"
        >
          <thead>
            <tr>
              {editable ? (
                <th scope="col" className="w-12 border-b border-line bg-surface-sunken px-2 py-2.5">
                  <input
                    type="checkbox"
                    className="size-5 cursor-pointer align-middle"
                    aria-label="Choose every line on this page"
                    checked={allTicked}
                    onChange={() =>
                      setTicked(allTicked ? new Set() : new Set(rows.map((r) => r.id)))
                    }
                  />
                </th>
              ) : null}
              <th
                scope="col"
                className="w-14 border-b border-line bg-surface-sunken px-2 py-2.5 text-right text-xs font-bold tracking-wider text-fg-subtle uppercase"
              >
                No.
              </th>
              {head}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr
                key={r.id}
                data-line={r.id}
                className={rowTint(ticked.has(r.id), problems[r.id] !== undefined, false)}
              >
                {editable ? (
                  <td className="border-b border-line px-2 py-2 align-top">
                    <input
                      type="checkbox"
                      className="mt-2.5 size-5 cursor-pointer"
                      aria-label={`Choose line ${String(r.no)}`}
                      checked={ticked.has(r.id)}
                      onChange={() =>
                        setTicked((t) => {
                          const n = new Set(t);
                          if (n.has(r.id)) n.delete(r.id);
                          else n.add(r.id);
                          return n;
                        })
                      }
                    />
                  </td>
                ) : null}
                <td className="border-b border-line px-2 py-2 text-right align-top font-mono text-xs text-fg-muted tabular-nums">
                  <span className="mt-3 block">{r.no}</span>
                </td>
                {row(r, (p) => edit(r, p), problems[r.id] ?? null)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <ul className={`space-y-2 ${tableFrom === '2xl' ? '2xl:hidden' : 'xl:hidden'}`} aria-label="Lines">
        {rows.map((r) => (
          <li
            key={r.id}
            data-line={r.id}
            className={`rounded-xl border p-3 ${rowTint(false, problems[r.id] !== undefined, true)}`}
          >
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-fg-subtle">Line {r.no}</span>
              {editable ? (
                <input
                  type="checkbox"
                  className="size-5 cursor-pointer"
                  aria-label={`Choose line ${String(r.no)}`}
                  checked={ticked.has(r.id)}
                  onChange={() =>
                    setTicked((t) => {
                      const n = new Set(t);
                      if (n.has(r.id)) n.delete(r.id);
                      else n.add(r.id);
                      return n;
                    })
                  }
                />
              ) : null}
            </div>
            <table className="block w-full">
              <tbody className="block">
                <tr className="grid grid-cols-2 gap-x-3 gap-y-2">
                  {row(r, (p) => edit(r, p), problems[r.id] ?? null)}
                </tr>
              </tbody>
            </table>
          </li>
        ))}
      </ul>
      {Object.entries(problems).length === 0 ? null : (
        <LiveRegion as="ul" kind="alert" className="space-y-0.5 text-sm text-red-700">
          {rows
            .filter((r) => problems[r.id] !== undefined)
            .map((r) => (
              <li key={r.id}>
                Line {r.no}: {problems[r.id]}
              </li>
            ))}
        </LiveRegion>
      )}

      {loading && data === null ? (
        <LiveRegion as="p" kind="status" className="text-sm text-fg-muted">
          Loading the lines…
        </LiveRegion>
      ) : null}
      {data !== null && matching === 0 && !loading ? (
        <p className="rounded-xl border border-dashed border-line p-6 text-center text-sm text-fg-muted">
          {settled === '' ? 'No lines yet.' : 'No line matches that.'}
        </p>
      ) : null}

      {matching > PAGE_SIZE ? (
        <nav aria-label="Pages of lines" className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className={`${buttonClass} gap-1`}
            disabled={offset === 0 || loading}
            onClick={() => void goTo(offset - PAGE_SIZE)}
          >
            <ChevronLeft className="size-4" aria-hidden />
            Earlier
          </button>
          <span className="px-1 text-sm text-fg-muted tabular-nums">
            Page {at.toLocaleString('en')} of {pages.toLocaleString('en')}
          </span>
          <button
            type="button"
            className={`${buttonClass} gap-1`}
            disabled={at >= pages || loading}
            onClick={() => void goTo(offset + PAGE_SIZE)}
          >
            Later
            <ChevronRight className="size-4" aria-hidden />
          </button>
          <label className="ml-2 flex items-center gap-2 text-sm text-fg">
            Go to line
            <input
              type="text"
              inputMode="numeric"
              className={`${fieldClass} h-10 w-24 text-right font-mono`}
              aria-label="Go to line number"
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  const n = Number(e.currentTarget.value.replace(/\D/g, ''));
                  if (n > 0)
                    void goTo(Math.floor((Math.min(n, matching) - 1) / PAGE_SIZE) * PAGE_SIZE);
                }
              }}
              autoComplete="off"
            />
          </label>
        </nav>
      ) : null}

      {importing ? (
        <ImportDialog
          api={api}
          money={money}
          words={importWords}
          onClose={() => setImporting(false)}
          onDone={() => {
            setImporting(false);
            void load(0, settled);
            setOffset(0);
          }}
        />
      ) : null}
    </div>
  );
}

function ImportDialog<L extends LineBase>({
  api,
  words,
  onClose,
  onDone,
}: {
  api: LinesApi<L>;
  words: ImportWords | undefined;
  money: (t: string) => string;
  onClose: () => void;
  onDone: () => void;
}) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<{
    added: number;
    problems: (ImportProblem | { row: number; text: string; message: string })[];
    failed: string | null;
  } | null>(null);
  const parsed = useMemo(() => parseLineRows(text, words?.blankQuantity === undefined ? {} : { blankQuantity: words.blankQuantity }), [text, words?.blankQuantity]);
  const readFile = async (file: File | undefined) => {
    if (file === undefined) return;
    if (file.size > 8_000_000) {
      setReport({
        added: 0,
        problems: [],
        failed: 'That file is over 8 MB. Split it into smaller lists.',
      });
      return;
    }
    setText(await file.text());
  };
  const go = async () => {
    setBusy(true);
    let added = 0;
    const problems: { row: number; text: string; message: string }[] = [...parsed.problems];
    let failed: string | null = null;
    for (const part of inChunks(parsed.rows, IMPORT_CHUNK * 4)) {
      const res = await attempt(api.importRows(part));
      if (!res.ok) {
        failed = res.error;
        break;
      }
      added += res.data.added;
      for (const p of res.data.problems)
        problems.push({ row: p.row, text: p.code, message: p.message });
    }
    setBusy(false);
    setReport({ added, problems: problems.sort((a, b) => a.row - b.row), failed });
  };
  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-backdrop/70 p-2 backdrop-blur-sm sm:p-6"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label={words?.title ?? 'Paste or import a list'}
        className="flex max-h-[96dvh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-line bg-surface-raised shadow-2xl"
      >
        <header className="border-b border-line p-4">
          <h2 className="font-semibold text-fg-strong">{words?.title ?? 'Paste or import a list'}</h2>
          <p className="text-xs text-fg-muted">
            {words?.help ?? (
              <>
                One item a row: <strong>code, quantity, price, unit</strong>. The code is the
                item&apos;s SKU or stock code; price and unit are optional. Tabs, commas and
                semicolons all work, so a spreadsheet can be pasted as it is.
              </>
            )}
          </p>
        </header>
        <div className="grid min-h-0 flex-1 gap-3 overflow-y-auto p-4 lg:grid-cols-2">
          <div className="space-y-2">
            <label htmlFor="import-text" className="block text-xs font-semibold text-fg">
              The list
            </label>
            <textarea
              id="import-text"
              rows={10}
              className={`${fieldClass} font-mono text-xs`}
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                setReport(null);
              }}
              placeholder={'SKU-001\t24\t150.00\nSKU-002\t6'}
            />
            <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-fg">
              <input
                type="file"
                accept=".csv,.tsv,.txt,text/csv,text/plain"
                className="text-xs"
                onChange={(e) => void readFile(e.target.files?.[0])}
              />
            </label>
          </div>
          <div className="space-y-2 text-sm">
            <p className="font-semibold text-fg-strong">
              {parsed.rows.length.toLocaleString('en')}{' '}
              {parsed.rows.length === 1 ? 'row' : 'rows'} read
              {parsed.problems.length > 0 ? `, ${String(parsed.problems.length)} to fix` : ''}
              {parsed.cut ? ', the rest left out (too long)' : ''}
            </p>
            {report === null ? null : (
              <LiveRegion as="div" kind="status">
                <p className="font-semibold text-fg-strong">
                  {report.added.toLocaleString('en')} {words?.done ?? 'added'}.
                </p>
                {report.failed === null ? null : (
                  <Tell kind="error" title={report.failed} />
                )}
                {report.problems.length === 0 ? null : (
                  <ul className="mt-1 max-h-56 space-y-0.5 overflow-y-auto text-xs text-red-700">
                    {report.problems.slice(0, 200).map((p) => (
                      <li key={`${String(p.row)}-${p.text}`}>
                        Row {p.row} ({p.text}): {p.message}
                      </li>
                    ))}
                    {report.problems.length > 200 ? (
                      <li>…and {report.problems.length - 200} more.</li>
                    ) : null}
                  </ul>
                )}
              </LiveRegion>
            )}
          </div>
        </div>
        <footer className="flex flex-wrap justify-end gap-2 border-t border-line p-3">
          <button
            type="button"
            className={buttonClass}
            disabled={busy}
            onClick={report === null ? onClose : onDone}
          >
            {report === null ? 'Cancel' : 'Done'}
          </button>
          <button
            type="button"
            className={primaryClass}
            disabled={busy || parsed.rows.length === 0 || report !== null}
            onClick={() => void go()}
          >
            {busy
              ? (words?.busy ?? 'Adding…')
              : `${words?.verb ?? 'Add'} ${parsed.rows.length.toLocaleString('en')} ${parsed.rows.length === 1 ? 'item' : 'items'}`}
          </button>
        </footer>
      </section>
    </div>
  );
}
