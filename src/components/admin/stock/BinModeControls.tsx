'use client';

import { useId, useState } from 'react';
import {
  binGoLiveAction,
  binGoLiveCheckAction,
  binWindDownAction,
  type BinLocationView,
} from '@/server/domains/stock/bin-actions';
import {
  Field,
  Message,
  attempt,
  buttonClass,
  fieldClass,
  primaryClass,
  type Notice,
} from '@/components/ui/screen-kit';

interface Check {
  blockers: string[];
  productsWithStock: number;
  bins: number;
}

/** Switching a location on for bins, and off again. Neither changes a quantity or a cost; the first puts all the stock in the unassigned bin. */
export function BinModeControls({
  location,
  onChanged,
}: {
  location: BinLocationView;
  onChanged: (words: string) => void;
}) {
  const uid = useId();
  const [check, setCheck] = useState<Check | null>(null);
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const on = location.mode !== 'off';

  const open = async () => {
    setBusy(true);
    setNotice(null);
    const res = await attempt(binGoLiveCheckAction(location.id));
    setBusy(false);
    if (res.ok && 'data' in res) setCheck(res.data);
    else setNotice({ kind: 'error', text: 'error' in res ? res.error : 'Something went wrong.' });
  };
  const switchOn = async () => {
    setBusy(true);
    const res = await attempt(binGoLiveAction(location.id));
    setBusy(false);
    if (res.ok && 'data' in res) {
      setCheck(null);
      onChanged(
        res.data.placed === 0
          ? 'Bins are on. The location holds no stock yet.'
          : `Bins are on. ${String(res.data.placed)} product${res.data.placed === 1 ? '' : 's'} started in the unassigned bin.`,
      );
    } else setNotice({ kind: 'error', text: 'error' in res ? res.error : 'Something went wrong.' });
  };
  const switchOff = async () => {
    setBusy(true);
    const res = await attempt(binWindDownAction(location.id, reason));
    setBusy(false);
    if (res.ok && 'data' in res) {
      setAsking(false);
      setReason('');
      onChanged(
        res.data.released === 0
          ? 'Bins are off.'
          : `Bins are off. ${String(res.data.released)} product${res.data.released === 1 ? '' : 's'} held in bins that were not for sale can be sold again.`,
      );
    } else setNotice({ kind: 'error', text: 'error' in res ? res.error : 'Something went wrong.' });
  };

  return (
    <div className="space-y-3">
      <Message notice={notice} />
      {!on && check === null ? (
        <button type="button" className={buttonClass} disabled={busy} onClick={() => void open()}>
          Switch on bins
        </button>
      ) : null}
      {!on && check !== null ? (
        <div
          className="space-y-2 rounded-xl border border-line bg-surface-sunken p-3 text-sm"
          role="group"
          aria-label="Switch on bins"
        >
          {check.blockers.length > 0 ? (
            <>
              <p className="font-semibold text-fg-strong">Bins cannot be switched on yet:</p>
              <ul className="list-disc space-y-0.5 pl-5 text-fg">
                {check.blockers.map((b) => (
                  <li key={b}>{b}</li>
                ))}
              </ul>
            </>
          ) : (
            <p className="text-fg">
              {check.productsWithStock === 0
                ? 'The location holds no stock.'
                : `${String(check.productsWithStock)} product${check.productsWithStock === 1 ? '' : 's'} with stock will start in the unassigned bin, and you move each to its place.`}{' '}
              No quantity or cost changes, and the books are not touched.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            {check.blockers.length === 0 ? (
              <button
                type="button"
                className={primaryClass}
                disabled={busy}
                onClick={() => void switchOn()}
              >
                {busy ? 'Switching on…' : 'Switch on'}
              </button>
            ) : null}
            <button
              type="button"
              className={buttonClass}
              disabled={busy}
              onClick={() => setCheck(null)}
            >
              {check.blockers.length === 0 ? 'Not now' : 'Close'}
            </button>
          </div>
        </div>
      ) : null}
      {on && !asking ? (
        <button type="button" className={buttonClass} onClick={() => setAsking(true)}>
          Switch off bins
        </button>
      ) : null}
      {on && asking ? (
        <form
          className="space-y-2 rounded-xl border border-line bg-surface-sunken p-3 text-sm"
          aria-label="Switch off bins"
          onSubmit={(e) => {
            e.preventDefault();
            void switchOff();
          }}
        >
          <p className="text-fg">
            The location goes back to one figure per product. The record of what was in each bin is
            kept. Stock held in bins that are not for sale can be sold again.
          </p>
          <Field id={`${uid}-why`} label="Why are bins being switched off?">
            <input
              id={`${uid}-why`}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className={`${fieldClass} max-w-md`}
              maxLength={200}
              autoComplete="off"
              autoFocus
            />
          </Field>
          <div className="flex flex-wrap gap-2">
            <button type="submit" className={primaryClass} disabled={busy || reason.trim() === ''}>
              {busy ? 'Switching off…' : 'Yes, switch off'}
            </button>
            <button
              type="button"
              className={buttonClass}
              disabled={busy}
              onClick={() => setAsking(false)}
            >
              Keep bins on
            </button>
          </div>
        </form>
      ) : null}
    </div>
  );
}
