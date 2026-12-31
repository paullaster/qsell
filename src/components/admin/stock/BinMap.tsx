'use client';

import { LiveRegion } from '@/components/feedback/LiveRegion';
import { Tell } from '@/components/feedback/Tell';
import { useEffect, useState } from 'react';
import { binMapAction } from '@/server/domains/stock/bin-actions';
import type { MapBin } from '@/server/domains/stock/bins';
import { attempt, buttonClass, primaryClass } from '@/components/ui/screen-kit';
import {
  MAP_STATES,
  MAP_STATE_WORDS,
  countStates,
  groupForMap,
  mapState,
  tileName,
  type MapState,
} from '@/lib/bins-map';
import { STORAGE_CLASSES, STORAGE_CLASS_WORDS, type StorageClass } from '@/lib/bins';

type Colour = 'use' | 'class';

/** Each state has a mark as well as a colour, so the map reads without telling colours apart. */
const STATE_STYLE: Record<MapState, { box: string; mark: string }> = {
  empty: { box: 'border-line bg-surface text-fg', mark: '' },
  partly: { box: 'border-sky-500/50 bg-sky-500/15 text-fg-strong', mark: '●' },
  full: { box: 'border-emerald-600/60 bg-emerald-500/25 text-fg-strong', mark: '■' },
  blocked: { box: 'border-amber-500/70 bg-amber-500/20 text-fg-strong', mark: '⦸' },
  retired: {
    box: 'border-dashed border-line bg-surface-sunken text-fg-muted line-through',
    mark: '–',
  },
};

const CLASS_STYLE: Record<StorageClass, { box: string; mark: string }> = {
  ambient: { box: 'border-line bg-surface text-fg', mark: 'A' },
  chilled: { box: 'border-sky-500/50 bg-sky-500/15 text-fg-strong', mark: 'C' },
  frozen: { box: 'border-indigo-500/50 bg-indigo-500/20 text-fg-strong', mark: 'F' },
  secure: { box: 'border-amber-500/60 bg-amber-500/20 text-fg-strong', mark: 'S' },
  hazard: { box: 'border-red-500/60 bg-red-500/20 text-fg-strong', mark: 'H' },
};

const limitWords = (b: MapBin): string => {
  const parts: string[] = [];
  if (b.capacityPositions !== null)
    parts.push(`${String(b.usedPositions)} of ${String(b.capacityPositions)} positions`);
  if (b.capacityWeightKg !== null)
    parts.push(`${String(b.usedWeightKg)} of ${String(b.capacityWeightKg)} kg`);
  if (b.capacityVolumeM3 !== null)
    parts.push(`${String(b.usedVolumeM3)} of ${String(b.capacityVolumeM3)} m³`);
  return parts.length === 0 ? 'No limits set' : parts.join(', ');
};

/** A drawing of the bins of a location, or of one container, in rows by the container they sit in. */
export function BinMap({
  locationId,
  separator,
  underId,
  onClose,
}: {
  locationId: string;
  separator: string;
  underId: string | null;
  onClose: () => void;
}) {
  const [colour, setColour] = useState<Colour>('use');
  const [state, setState] = useState<{
    bins: MapBin[];
    more: boolean;
    scope: string | null;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    void attempt(binMapAction(locationId, { underId })).then((res) => {
      if (!current) return;
      if (res.ok && 'data' in res) setState(res.data);
      else setError('error' in res ? res.error : 'Could not load the map.');
    });
    return () => {
      current = false;
    };
  }, [locationId, underId]);

  const bins = state?.bins ?? [];
  const groups = groupForMap(bins);
  const counts = countStates(bins);
  const chosen = bins.find((b) => b.id === picked) ?? null;
  const style = (b: MapBin) =>
    colour === 'use' ? STATE_STYLE[mapState(b)] : CLASS_STYLE[b.storageClass as StorageClass];
  const where = (path: string) =>
    path === '' ? 'Top of the location' : path.split('/').join(separator);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-semibold text-fg">Colour by</span>
        {(
          [
            ['use', 'What is in it'],
            ['class', 'Storage class'],
          ] as const
        ).map(([id, words]) => (
          <button
            key={id}
            type="button"
            aria-pressed={colour === id}
            className={colour === id ? primaryClass : buttonClass}
            onClick={() => setColour(id)}
          >
            {words}
          </button>
        ))}
      </div>

      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-fg" aria-label="Key">
        {colour === 'use'
          ? MAP_STATES.map((s) => (
              <li key={s} className="flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className={`inline-flex size-5 items-center justify-center rounded border text-[10px] ${STATE_STYLE[s].box}`}
                >
                  {STATE_STYLE[s].mark}
                </span>
                {MAP_STATE_WORDS[s]}: {counts[s]}
              </li>
            ))
          : STORAGE_CLASSES.map((c) => (
              <li key={c} className="flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className={`inline-flex size-5 items-center justify-center rounded border text-[10px] ${CLASS_STYLE[c].box}`}
                >
                  {CLASS_STYLE[c].mark}
                </span>
                {STORAGE_CLASS_WORDS[c]}: {bins.filter((b) => b.storageClass === c).length}
              </li>
            ))}
      </ul>

      <Tell kind="error" title={error} />
      {state === null && error === null ? (
        <p className="text-sm text-fg-muted" aria-busy="true">
          Loading…
        </p>
      ) : null}
      {state !== null && bins.length === 0 ? (
        <p className="text-sm text-fg-muted">There are no bins to draw here yet.</p>
      ) : null}
      {state?.more === true ? (
        <p className="text-xs text-fg-muted">
          Only the first {String(bins.length)} bins are drawn. Open a container to see the rest.
        </p>
      ) : null}

      <div className="space-y-4">
        {groups.map((g) => (
          <section key={g.parent} aria-label={where(g.parent)}>
            <h4 className="mb-1.5 font-mono text-xs font-semibold text-fg-muted">
              {where(g.parent)}
            </h4>
            <ul className="flex flex-wrap gap-1.5">
              {g.bins.map((b) => {
                const s = style(b);
                const words = `${b.fullCode}: ${MAP_STATE_WORDS[mapState(b)]}, ${STORAGE_CLASS_WORDS[b.storageClass as StorageClass]}`;
                return (
                  <li key={b.id}>
                    <button
                      type="button"
                      aria-label={words}
                      aria-pressed={picked === b.id}
                      title={words}
                      onClick={() => setPicked(picked === b.id ? null : b.id)}
                      className={`flex min-h-12 min-w-12 cursor-pointer flex-col items-center justify-center rounded-lg border px-2 py-1 font-mono text-xs ${s.box} ${picked === b.id ? 'ring-2 ring-indigo-500' : ''}`}
                    >
                      <span>{tileName(b)}</span>
                      <span aria-hidden="true" className="text-[10px] leading-none">
                        {s.mark === '' ? ' ' : s.mark}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>

      {chosen === null ? null : (
        <LiveRegion as="div" className="rounded-xl border border-line bg-surface-sunken p-3 text-sm" kind="status">
          <p className="font-semibold text-fg-strong">
            <span className="font-mono">{chosen.fullCode}</span>:{' '}
            {MAP_STATE_WORDS[mapState(chosen)]}
          </p>
          <p className="mt-1 text-xs text-fg-muted">
            {chosen.binTypeName ?? 'Bin'},{' '}
            {STORAGE_CLASS_WORDS[chosen.storageClass as StorageClass].toLowerCase()}.{' '}
            {limitWords(chosen)}.
            {chosen.blockReason === null ? '' : ` Blocked: ${chosen.blockReason}.`}
          </p>
        </LiveRegion>
      )}

      <button type="button" className={buttonClass} onClick={onClose}>
        Close
      </button>
    </div>
  );
}
