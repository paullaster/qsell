'use client';

import { useId, useState } from 'react';
import {
  binsPageAction,
  renameBinAction,
  restoreBinAction,
  retireBinAction,
  type BinLocationView,
} from '@/server/domains/stock/bin-actions';
import type { BinNodeView } from '@/server/domains/stock/bins';
import { usePagedList, type PageResult } from '@/components/ui/usePagedList';
import {
  Chip,
  Message,
  attempt,
  buttonClass,
  cardClass,
  fieldClass,
  primaryClass,
  type Notice,
} from '@/components/ui/screen-kit';
import { STORAGE_CLASS_WORDS, type StorageClass } from '@/lib/bins';
import { has } from '@/lib/values';
import { BinWizard } from './BinWizard';
import { BinImport } from './BinImport';
import { BinLabels } from './BinLabels';
import { BinMap } from './BinMap';
import { BinEditor } from './BinEditor';

interface Trail {
  id: string;
  fullCode: string;
}
interface Totals {
  bins: number;
  containers: number;
  retired: number;
}

function placeWords(row: BinNodeView, levelName: string): string {
  if (row.isSystem) return 'Holds stock that has no place yet';
  if (row.isLeaf) return row.binTypeName ?? 'Bin';
  return levelName;
}

type Working = { kind: 'edit' | 'rename' | 'retire'; id: string } | null;

/** The layout of one location, a level at a time: open a container to see what is in it, or search for a bin by its code or label. */
export function BinLayoutView({ location, may }: { location: BinLocationView; may: boolean }) {
  const uid = useId();
  const [parent, setParent] = useState<Trail | null>(null);
  const [query, setQuery] = useState('');
  const [showRetired, setShowRetired] = useState(false);
  const [panel, setPanel] = useState<'wizard' | 'import' | 'labels' | 'map' | null>(null);
  const [working, setWorking] = useState<Working>(null);
  const [trail, setTrail] = useState<Trail[]>([]);
  const [totals, setTotals] = useState<Totals | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);

  const list = usePagedList<
    BinNodeView,
    { parentId: string | null; query: string; showRetired: boolean }
  >({
    load: async (filters, cursor) => {
      const res = await binsPageAction(location.id, { ...filters, cursor });
      if (res.ok) {
        setTrail(res.data.trail);
        setTotals(res.data.totals);
        return {
          ok: true,
          data: { rows: res.data.rows, nextCursor: res.data.nextCursor },
        } satisfies PageResult<BinNodeView>;
      }
      return res;
    },
    filters: { parentId: parent?.id ?? null, query: query.trim(), showRetired },
  });

  const done = (text: string) => {
    setNotice({ kind: 'ok', text });
    setWorking(null);
    list.reload();
  };
  const run = async (call: Promise<{ ok: boolean; error?: string }>, success: string) => {
    setBusy(true);
    setNotice(null);
    const res = await attempt(call);
    setBusy(false);
    if (res.ok) done(success);
    else
      setNotice({
        kind: 'error',
        text:
          'error' in res && has(res.error) ? res.error : 'Something went wrong. Please try again.',
      });
  };

  const open = (which: 'wizard' | 'import' | 'labels' | 'map') => {
    setNotice(null);
    setPanel(which);
  };

  const searching = query.trim() !== '';
  const levelName = (level: number) => location.levels?.[level - 1] ?? 'Place';

  return (
    <div className="space-y-4">
      <Message notice={notice} />

      {panel === 'wizard' && may ? (
        <section className={`${cardClass} space-y-3`} aria-label="Make bins">
          <h3 className="text-sm font-bold text-fg-strong">Make bins</h3>
          <BinWizard
            location={location}
            onClose={() => setPanel(null)}
            onMade={(words) => {
              setPanel(null);
              done(words);
            }}
          />
        </section>
      ) : null}
      {panel === 'import' && may ? (
        <section className={`${cardClass} space-y-3`} aria-label="Import bins">
          <h3 className="text-sm font-bold text-fg-strong">Import bins from a file</h3>
          <BinImport
            locationId={location.id}
            onClose={() => setPanel(null)}
            onImported={(words) => {
              setPanel(null);
              done(words);
            }}
          />
        </section>
      ) : null}
      {panel === 'map' ? (
        <section className={`${cardClass} space-y-3`} aria-label="Map">
          <h3 className="text-sm font-bold text-fg-strong">
            Map{parent === null ? '' : ` of ${parent.fullCode}`}
          </h3>
          <BinMap
            locationId={location.id}
            separator={location.separator}
            underId={parent?.id ?? null}
            onClose={() => setPanel(null)}
          />
        </section>
      ) : null}
      {panel === 'labels' ? (
        <section className={`${cardClass} space-y-3`} aria-label="Print labels">
          <h3 className="text-sm font-bold text-fg-strong">
            Print labels{parent === null ? '' : ` for ${parent.fullCode}`}
          </h3>
          <BinLabels
            locationId={location.id}
            locationCode={location.code}
            underId={parent?.id ?? null}
            onClose={() => setPanel(null)}
          />
        </section>
      ) : null}
      {panel === null ? (
        <div className="flex flex-wrap gap-2">
          {may ? (
            <>
              <button type="button" className={primaryClass} onClick={() => open('wizard')}>
                Make bins
              </button>
              <button type="button" className={buttonClass} onClick={() => open('import')}>
                Import bins
              </button>
            </>
          ) : null}
          <button type="button" className={buttonClass} onClick={() => open('map')}>
            Map
          </button>
          <button type="button" className={buttonClass} onClick={() => open('labels')}>
            Print labels
          </button>
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,22rem)_auto] sm:items-end">
        <div>
          <label htmlFor={`${uid}-search`} className="sr-only">
            Find a bin
          </label>
          <input
            id={`${uid}-search`}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Find a bin by its code or label"
            className={fieldClass}
            autoComplete="off"
          />
        </div>
        <label className="flex min-h-10 items-center gap-2 text-sm text-fg">
          <input
            type="checkbox"
            checked={showRetired}
            onChange={(e) => setShowRetired(e.target.checked)}
          />
          Show retired places
        </label>
      </div>

      {totals === null ? null : (
        <p className="text-xs text-fg-muted">
          {totals.bins === 0
            ? 'No bins yet.'
            : `${String(totals.bins)} bin${totals.bins === 1 ? '' : 's'} in ${String(totals.containers)} container${totals.containers === 1 ? '' : 's'}.`}
          {totals.retired > 0 ? ` ${String(totals.retired)} retired.` : ''}
        </p>
      )}

      {searching ? null : (
        <nav aria-label="Where you are" className="flex flex-wrap items-center gap-1.5 text-sm">
          <button
            type="button"
            className={
              parent === null ? 'font-bold text-fg-strong' : 'text-indigo-600 hover:underline'
            }
            onClick={() => setParent(null)}
            disabled={parent === null}
          >
            {location.code}
          </button>
          {trail.map((t, i) => (
            <span key={t.id} className="flex items-center gap-1.5">
              <span aria-hidden="true" className="text-fg-muted">
                ›
              </span>
              <button
                type="button"
                className={
                  i === trail.length - 1
                    ? 'font-bold text-fg-strong'
                    : 'text-indigo-600 hover:underline'
                }
                disabled={i === trail.length - 1}
                onClick={() => setParent(t)}
              >
                {t.fullCode}
              </button>
            </span>
          ))}
        </nav>
      )}

      {list.phase === 'error' ? (
        <p role="alert" className="text-sm text-red-700">
          {list.error}{' '}
          <button type="button" className={buttonClass} onClick={list.retry}>
            Try again
          </button>
        </p>
      ) : null}
      {list.phase === 'loading' ? (
        <p role="status" className="text-sm text-fg-muted">
          Loading…
        </p>
      ) : null}

      <ul className="space-y-2" aria-label="Places in this location">
        {list.rows.map((row) => (
          <li
            key={row.id}
            className={`rounded-xl border border-line bg-surface-raised p-3 sm:p-4 ${row.isActive ? '' : 'opacity-70'}`}
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-bold break-words text-fg-strong">
                  <span className="font-mono">{row.isSystem ? 'Unassigned' : row.fullCode}</span>
                  {row.isLeaf ? (
                    <span className="ml-2 font-mono text-[11px] font-normal text-fg-muted">
                      {row.labelCode}
                    </span>
                  ) : null}
                </p>
                <p className="mt-1.5 flex flex-wrap gap-1.5">
                  <Chip tone="gray">{placeWords(row, levelName(row.level))}</Chip>
                  {row.isLeaf && !row.isSystem ? (
                    <Chip tone="gray">{STORAGE_CLASS_WORDS[row.storageClass as StorageClass]}</Chip>
                  ) : null}
                  {row.isLeaf ? null : (
                    <Chip tone="gray">
                      {row.binCount === 0
                        ? 'No bins'
                        : `${String(row.binCount)} bin${row.binCount === 1 ? '' : 's'}`}
                    </Chip>
                  )}
                  {row.blockInbound || row.blockOutbound || row.blockCount ? (
                    <Chip tone="amber">
                      Blocked{has(row.blockReason) ? `: ${row.blockReason}` : ''}
                    </Chip>
                  ) : null}
                  {row.isActive ? null : <Chip tone="amber">Retired</Chip>}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {row.isLeaf ? null : (
                  <button
                    type="button"
                    className={buttonClass}
                    onClick={() => {
                      setQuery('');
                      setParent({ id: row.id, fullCode: row.fullCode });
                    }}
                    aria-label={`Open ${row.fullCode}`}
                  >
                    Open
                  </button>
                )}
                {may && !row.isSystem && row.isActive ? (
                  <>
                    {row.isLeaf ? (
                      <button
                        type="button"
                        className={buttonClass}
                        disabled={busy}
                        onClick={() => setWorking({ kind: 'edit', id: row.id })}
                        aria-label={`Edit ${row.fullCode}`}
                      >
                        Edit
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className={buttonClass}
                      disabled={busy}
                      onClick={() => setWorking({ kind: 'rename', id: row.id })}
                      aria-label={`Rename ${row.fullCode}`}
                    >
                      Rename
                    </button>
                    <button
                      type="button"
                      className={buttonClass}
                      disabled={busy}
                      onClick={() => setWorking({ kind: 'retire', id: row.id })}
                      aria-label={`Retire ${row.fullCode}`}
                    >
                      Retire
                    </button>
                  </>
                ) : null}
                {may && !row.isActive ? (
                  <button
                    type="button"
                    className={buttonClass}
                    disabled={busy}
                    onClick={() =>
                      void run(restoreBinAction(row.id), `${row.fullCode} is in use again.`)
                    }
                    aria-label={`Bring back ${row.fullCode}`}
                  >
                    Bring back
                  </button>
                ) : null}
              </div>
            </div>

            {working?.id === row.id && working.kind === 'edit' ? (
              <BinEditor
                bin={row}
                onClose={() => setWorking(null)}
                onSaved={() => done(`${row.fullCode} saved.`)}
              />
            ) : null}
            {working?.id === row.id && working.kind === 'rename' ? (
              <RenameForm
                row={row}
                busy={busy}
                onCancel={() => setWorking(null)}
                onRename={(segment) =>
                  void run(renameBinAction(row.id, segment), `${row.fullCode} renamed.`)
                }
              />
            ) : null}
            {working?.id === row.id && working.kind === 'retire' ? (
              <RetireForm
                row={row}
                busy={busy}
                onCancel={() => setWorking(null)}
                onRetire={(reason) =>
                  void run(retireBinAction(row.id, reason), `${row.fullCode} retired.`)
                }
              />
            ) : null}
          </li>
        ))}
      </ul>

      {list.phase === 'idle' && list.rows.length === 0 ? (
        <p className="rounded-xl border border-dashed border-line p-6 text-center text-sm text-fg-muted">
          {searching
            ? 'No bin matches that.'
            : 'Nothing here yet. Use Make bins to lay out this location.'}
        </p>
      ) : null}
      {list.cursor !== null ? (
        <button
          type="button"
          className={buttonClass}
          onClick={list.loadMore}
          disabled={list.phase === 'more'}
        >
          {list.phase === 'more' ? 'Loading…' : 'Show more'}
        </button>
      ) : null}
    </div>
  );
}

function RenameForm({
  row,
  busy,
  onCancel,
  onRename,
}: {
  row: BinNodeView;
  busy: boolean;
  onCancel: () => void;
  onRename: (segment: string) => void;
}) {
  const uid = useId();
  const [segment, setSegment] = useState(row.segment);
  return (
    <form
      className="mt-3 space-y-2 border-t border-line pt-3"
      aria-label={`Rename ${row.fullCode}`}
      onSubmit={(e) => {
        e.preventDefault();
        onRename(segment);
      }}
    >
      <label htmlFor={`${uid}-seg`} className="block text-xs font-semibold text-fg">
        New code for this {row.isLeaf ? 'bin' : 'container'}
      </label>
      <input
        id={`${uid}-seg`}
        value={segment}
        onChange={(e) => setSegment(e.target.value)}
        className={`${fieldClass} max-w-xs`}
        maxLength={12}
        autoComplete="off"
        autoFocus
      />
      {row.isLeaf ? null : (
        <p className="text-[11px] text-fg-muted">
          The codes of everything inside it change with it. Printed labels keep working.
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button
          type="submit"
          className={primaryClass}
          disabled={busy || segment.trim() === '' || segment.trim() === row.segment}
        >
          Rename
        </button>
        <button type="button" className={buttonClass} onClick={onCancel} disabled={busy}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function RetireForm({
  row,
  busy,
  onCancel,
  onRetire,
}: {
  row: BinNodeView;
  busy: boolean;
  onCancel: () => void;
  onRetire: (reason: string) => void;
}) {
  const uid = useId();
  const [reason, setReason] = useState('');
  return (
    <form
      className="mt-3 space-y-2 border-t border-line pt-3"
      aria-label={`Retire ${row.fullCode}`}
      onSubmit={(e) => {
        e.preventDefault();
        onRetire(reason);
      }}
    >
      <label htmlFor={`${uid}-why`} className="block text-xs font-semibold text-fg">
        Why is {row.fullCode} being retired?
      </label>
      <input
        id={`${uid}-why`}
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        className={`${fieldClass} max-w-md`}
        maxLength={200}
        autoComplete="off"
        autoFocus
      />
      <p className="text-[11px] text-fg-muted">
        {row.isLeaf ? 'The bin' : 'Everything inside it'} stops being offered for stock. Its history
        stays, and it can be brought back.
      </p>
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={primaryClass} disabled={busy || reason.trim() === ''}>
          Yes, retire it
        </button>
        <button type="button" className={buttonClass} onClick={onCancel} disabled={busy}>
          Keep it
        </button>
      </div>
    </form>
  );
}
