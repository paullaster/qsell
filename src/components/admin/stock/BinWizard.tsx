'use client';

import { LiveRegion } from '@/components/feedback/LiveRegion';
import { useId, useState } from 'react';
import {
  createBinLayoutAction,
  previewBinLayoutAction,
  type BinLocationView,
} from '@/server/domains/stock/bin-actions';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import {
  Field,
  Message,
  attempt,
  buttonClass,
  fieldClass,
  primaryClass,
  type Notice,
} from '@/components/ui/screen-kit';
import type { Choice } from '@/lib/payment-options';

const EXAMPLES = ['DRY', '01 to 12', 'A to D'];

interface Preview {
  total: number;
  leaves: number;
  already: number;
  sample: string[];
}

/**
 * Makes many bins from a pattern: a range of numbers (01 to 12), of letters (A to D) or a list (Cold, Dry) for each level.
 * What it would make is shown first, and accepting it makes it in one step.
 */
export function BinWizard({
  location,
  onMade,
  onClose,
}: {
  location: BinLocationView;
  onMade: (words: string) => void;
  onClose: () => void;
}) {
  const uid = useId();
  const levels = location.levels ?? [];
  const [patterns, setPatterns] = useState<string[]>(levels.map(() => ''));
  const [type, setType] = useState<Choice | null>(null);
  const [storageClass, setStorageClass] = useState<Choice | null>({
    id: 'ambient',
    label: 'Ambient',
  });
  const [snake, setSnake] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);

  // The levels filled in from the outside; a gap or anything after it means the pattern is not usable yet.
  const firstEmpty = patterns.findIndex((p) => p.trim() === '');
  const used = firstEmpty === -1 ? patterns.length : firstEmpty;
  const usable = used > 0 && patterns.slice(used).every((p) => p.trim() === '');
  const input = () => ({
    patterns: patterns.slice(0, used),
    binTypeId: type?.id,
    storageClass: storageClass?.id,
    snake,
  });
  const changed =
    <T,>(set: (v: T) => void) =>
    (value: T) => {
      set(value);
      setPreview(null);
    };

  const check = async () => {
    setBusy(true);
    setNotice(null);
    const res = await attempt(previewBinLayoutAction(location.id, input()));
    setBusy(false);
    if (res.ok && 'data' in res) setPreview(res.data);
    else setNotice({ kind: 'error', text: 'error' in res ? res.error : 'Something went wrong.' });
  };

  const make = async () => {
    setBusy(true);
    setNotice(null);
    const res = await attempt(createBinLayoutAction(location.id, input()));
    setBusy(false);
    if (res.ok && 'data' in res) {
      const r = res.data as { made: number; alreadyThere: number };
      onMade(
        r.made === 0
          ? 'Every bin in that pattern was already there.'
          : `${String(r.made)} bin${r.made === 1 ? '' : 's'} made${r.alreadyThere > 0 ? `, ${String(r.alreadyThere)} already there` : ''}.`,
      );
    } else setNotice({ kind: 'error', text: 'error' in res ? res.error : 'Something went wrong.' });
  };

  return (
    <form
      className="space-y-4"
      aria-label="Make bins from a pattern"
      onSubmit={(e) => {
        e.preventDefault();
        void check();
      }}
    >
      <Message notice={notice} />
      <p className="text-xs text-fg-muted">
        For each level write a range such as <span className="font-mono">01 to 12</span> or{' '}
        <span className="font-mono">A to D</span>, or a list such as{' '}
        <span className="font-mono">Cold, Dry</span>. Leave the deeper levels empty to make bins at
        the level you stop.
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        {levels.map((name, i) => (
          <Field key={name} id={`${uid}-p${String(i)}`} label={name}>
            <input
              id={`${uid}-p${String(i)}`}
              value={patterns[i] ?? ''}
              onChange={(e) => {
                setPatterns((all) => all.map((p, j) => (j === i ? e.target.value : p)));
                setPreview(null);
              }}
              className={fieldClass}
              autoComplete="off"
              placeholder={EXAMPLES[i] ?? 'A to D'}
            />
          </Field>
        ))}
        <ChoicePicker
          label="Bin type"
          source="stock-bin-types"
          choice={type}
          onChoice={changed(setType)}
          placeholder="Choose a bin type"
          required
        />
        <ChoicePicker
          label="Storage class"
          source="stock-storage-classes"
          choice={storageClass}
          onChoice={changed(setStorageClass)}
          required
        />
      </div>
      {levels.length > 2 ? (
        <label className="flex min-h-10 items-center gap-2 text-sm text-fg">
          <input
            type="checkbox"
            checked={snake}
            onChange={(e) => {
              setSnake(e.target.checked);
              setPreview(null);
            }}
          />
          Walk every second {(levels[1] ?? 'aisle').toLowerCase()} backwards, so a picker goes up
          one and down the next
        </label>
      ) : null}

      {preview === null ? null : (
        <LiveRegion as="div" className="rounded-xl border border-line bg-surface-sunken p-3 text-sm" kind="status">
          <p className="font-semibold text-fg-strong">
            {String(preview.leaves)} bin{preview.leaves === 1 ? '' : 's'} in {String(preview.total)}{' '}
            place{preview.total === 1 ? '' : 's'}
            {preview.already > 0
              ? `, ${String(preview.already)} already there and left as they are`
              : ''}
          </p>
          <p className="mt-1 font-mono text-xs break-words text-fg-muted">
            {preview.sample.join('   ')}
            {preview.leaves > preview.sample.length ? '   …' : ''}
          </p>
        </LiveRegion>
      )}

      <div className="flex flex-wrap gap-2">
        <button
          type="submit"
          className={preview === null ? primaryClass : buttonClass}
          disabled={busy || !usable || type === null}
        >
          {busy && preview === null ? 'Checking…' : 'See what this makes'}
        </button>
        {preview === null ? null : (
          <button
            type="button"
            className={primaryClass}
            disabled={busy}
            onClick={() => void make()}
          >
            {busy
              ? 'Making…'
              : `Make ${String(preview.leaves - preview.already)} bin${preview.leaves - preview.already === 1 ? '' : 's'}`}
          </button>
        )}
        <button type="button" className={buttonClass} onClick={onClose} disabled={busy}>
          Close
        </button>
      </div>
    </form>
  );
}
