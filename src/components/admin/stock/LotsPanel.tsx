'use client';

import { useEffect, useId, useState } from 'react';
import {
  expireLotsAction,
  lotHoldingsAction,
  lotsPageAction,
  productTrackingAction,
  setLotStateAction,
  setProductTrackingAction,
} from '@/server/domains/stock/bin-actions';
import type { LotHolding, LotView } from '@/server/domains/stock/lots';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { usePagedList } from '@/components/ui/usePagedList';
import {
  Chip,
  Field,
  Message,
  attempt,
  buttonClass,
  cardClass,
  fieldClass,
  primaryClass,
  type Notice,
} from '@/components/ui/screen-kit';
import { LOT_STATE_WORDS, TRACKING_WORDS, isTrackingKind, type LotState } from '@/lib/lots';
import type { Choice } from '@/lib/payment-options';

export interface LotRights {
  manage: boolean;
  hold: boolean;
}

const BANDS: [string, string][] = [
  ['all', 'All'],
  ['near', 'Near expiry'],
  ['expired', 'Expired'],
  ['hold', 'On hold'],
  ['recalled', 'Recalled'],
];

const STATE_TONE: Record<LotState, 'green' | 'amber' | 'red' | 'gray'> = {
  ok: 'green',
  hold: 'amber',
  recalled: 'red',
  expired: 'red',
};

const daysWords = (row: LotView): string => {
  if (row.daysLeft === null) return 'No expiry date';
  if (row.daysLeft < 0)
    return `Expired ${String(-row.daysLeft)} day${row.daysLeft === -1 ? '' : 's'} ago`;
  if (row.daysLeft === 0) return 'Expires today';
  return `${String(row.daysLeft)} day${row.daysLeft === 1 ? '' : 's'} left`;
};

/** Batches of every product: what is near its date, what is expired or held, where each batch is, and which products are followed by batch. */
export function LotsPanel({ can }: { can: LotRights }) {
  const uid = useId();
  const [query, setQuery] = useState('');
  const [band, setBand] = useState('all');
  const [withStock, setWithStock] = useState(true);
  const [open, setOpen] = useState<{
    id: string;
    what: 'where' | 'hold' | 'ok' | 'recalled';
  } | null>(null);
  const [notice, setNotice] = useState<Notice>(null);

  const list = usePagedList<LotView, { query: string; band: string; withStock: boolean }>({
    load: (filters, cursor) => lotsPageAction({ ...filters, cursor }),
    filters: { query: query.trim(), band, withStock },
  });
  const { reload } = list;

  // Batches whose date has passed are marked when the screen opens, so what is shown is up to date.
  useEffect(() => {
    if (!can.manage) return;
    void attempt(expireLotsAction()).then((res) => {
      if (res.ok && 'data' in res && res.data.expired > 0) reload();
    });
  }, [can.manage, reload]);

  return (
    <div className="space-y-4">
      <Message notice={notice} />
      {can.manage ? (
        <TrackingCard onSaved={(words) => setNotice({ kind: 'ok', text: words })} />
      ) : null}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,22rem)_auto] sm:items-end">
        <div>
          <label htmlFor={`${uid}-search`} className="sr-only">
            Find a product or a batch
          </label>
          <input
            id={`${uid}-search`}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Find a product or a batch"
            className={fieldClass}
            autoComplete="off"
          />
        </div>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Show">
          {BANDS.map(([id, words]) => (
            <button
              key={id}
              type="button"
              aria-pressed={band === id}
              className={band === id ? primaryClass : buttonClass}
              onClick={() => setBand(id)}
            >
              {words}
            </button>
          ))}
        </div>
      </div>
      <label className="flex min-h-10 items-center gap-2 text-sm text-fg">
        <input
          type="checkbox"
          checked={!withStock}
          onChange={(e) => setWithStock(!e.target.checked)}
        />
        Include batches with no stock left
      </label>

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

      <ul className="space-y-2" aria-label="Batches">
        {list.rows.map((row) => (
          <li key={row.id} className="rounded-xl border border-line bg-surface-raised p-3 sm:p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-bold break-words text-fg-strong">
                  {row.productName}{' '}
                  <span className="font-mono text-[11px] font-normal text-fg-muted">{row.sku}</span>
                </p>
                <p className="mt-1 text-sm text-fg">
                  Batch <span className="font-mono">{row.code}</span>
                  <span className="text-fg-muted"> · {String(row.onHand)} in bins</span>
                </p>
                <p className="mt-1.5 flex flex-wrap gap-1.5">
                  <Chip tone={STATE_TONE[row.state]}>{LOT_STATE_WORDS[row.state]}</Chip>
                  {row.expiresOn === null ? null : (
                    <Chip
                      tone={row.band === 'near' || row.band === 'expired' ? 'amber' : 'gray'}
                    >{`${row.expiresOn} · ${daysWords(row)}`}</Chip>
                  )}
                  {row.expiresOn === null ? <Chip tone="gray">No expiry date</Chip> : null}
                </p>
                {row.state === 'ok' || row.stateReason === null ? null : (
                  <p className="mt-1 text-xs text-fg-muted">{row.stateReason}</p>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  className={buttonClass}
                  onClick={() =>
                    setOpen(
                      open?.id === row.id && open.what === 'where'
                        ? null
                        : { id: row.id, what: 'where' },
                    )
                  }
                  aria-label={`Where is batch ${row.code}`}
                >
                  Where is it
                </button>
                {can.hold && row.state === 'ok' ? (
                  <>
                    <button
                      type="button"
                      className={buttonClass}
                      onClick={() => setOpen({ id: row.id, what: 'hold' })}
                      aria-label={`Put batch ${row.code} on hold`}
                    >
                      Hold
                    </button>
                    <button
                      type="button"
                      className={buttonClass}
                      onClick={() => setOpen({ id: row.id, what: 'recalled' })}
                      aria-label={`Recall batch ${row.code}`}
                    >
                      Recall
                    </button>
                  </>
                ) : null}
                {can.hold && row.state === 'hold' ? (
                  <>
                    <button
                      type="button"
                      className={buttonClass}
                      onClick={() => setOpen({ id: row.id, what: 'ok' })}
                      aria-label={`Release batch ${row.code}`}
                    >
                      Release
                    </button>
                    <button
                      type="button"
                      className={buttonClass}
                      onClick={() => setOpen({ id: row.id, what: 'recalled' })}
                      aria-label={`Recall batch ${row.code}`}
                    >
                      Recall
                    </button>
                  </>
                ) : null}
                {can.hold && row.state === 'recalled' ? (
                  <button
                    type="button"
                    className={buttonClass}
                    onClick={() => setOpen({ id: row.id, what: 'hold' })}
                    aria-label={`Put batch ${row.code} on hold`}
                  >
                    Move to hold
                  </button>
                ) : null}
              </div>
            </div>
            {open?.id === row.id && open.what === 'where' ? <Holdings lotId={row.id} /> : null}
            {open?.id === row.id && open.what !== 'where' ? (
              <StateForm
                row={row}
                to={open.what}
                onCancel={() => setOpen(null)}
                onDone={(words) => {
                  setOpen(null);
                  setNotice({ kind: 'ok', text: words });
                  reload();
                }}
              />
            ) : null}
          </li>
        ))}
      </ul>

      {list.phase === 'idle' && list.rows.length === 0 ? (
        <p className="rounded-xl border border-dashed border-line p-6 text-center text-sm text-fg-muted">
          {query.trim() === '' && band === 'all'
            ? 'No batches yet. Batches appear when a product that is followed by batch is received.'
            : 'No batch matches that.'}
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

function Holdings({ lotId }: { lotId: string }) {
  const [rows, setRows] = useState<LotHolding[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    void attempt(lotHoldingsAction(lotId)).then((res) => {
      if (!current) return;
      if (res.ok && 'data' in res) setRows(res.data.holdings);
      else setError('error' in res ? res.error : 'Could not load where it is.');
    });
    return () => {
      current = false;
    };
  }, [lotId]);
  return (
    <div className="mt-3 border-t border-line pt-3 text-sm">
      {error === null ? null : (
        <p role="alert" className="text-red-700">
          {error}
        </p>
      )}
      {rows === null && error === null ? <p className="text-fg-muted">Loading…</p> : null}
      {rows?.length === 0 ? (
        <p className="text-fg-muted">None of this batch is in a bin now.</p>
      ) : null}
      <ul className="space-y-1">
        {(rows ?? []).map((r) => (
          <li key={`${r.locationCode}-${r.binCode}`} className="flex flex-wrap gap-x-3">
            <span className="font-mono">
              {r.locationCode} · {r.binCode === 'UNASSIGNED' ? 'Unassigned' : r.binCode}
            </span>
            <span>{String(r.onHand)}</span>
            {r.unavailable ? <Chip tone="amber">Not for sale</Chip> : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

const ACTION_WORDS: Record<string, { ask: string; done: string; effect: string }> = {
  hold: {
    ask: 'Why is it going on hold?',
    done: 'on hold',
    effect: 'It cannot be sold or transferred until it is released.',
  },
  ok: { ask: 'Why is it being released?', done: 'released', effect: 'It can be sold again.' },
  recalled: {
    ask: 'Why is it being recalled?',
    done: 'recalled',
    effect:
      'It cannot be sold, and cannot go back on sale. Use Where is it to find every bin that holds it.',
  },
};

function StateForm({
  row,
  to,
  onCancel,
  onDone,
}: {
  row: LotView;
  to: Exclude<LotState, 'expired'>;
  onCancel: () => void;
  onDone: (words: string) => void;
}) {
  const uid = useId();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const words = ACTION_WORDS[to] ?? ACTION_WORDS.hold;
  const submit = async () => {
    setBusy(true);
    setNotice(null);
    const res = await attempt(setLotStateAction(row.id, to, reason));
    setBusy(false);
    if (res.ok) onDone(`Batch ${row.code} of ${row.productName} is ${words?.done ?? 'changed'}.`);
    else setNotice({ kind: 'error', text: res.error });
  };
  return (
    <form
      className="mt-3 space-y-2 border-t border-line pt-3"
      aria-label={`Batch ${row.code}`}
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <Message notice={notice} />
      <Field id={`${uid}-why`} label={words?.ask ?? 'Why?'} hint={words?.effect}>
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
          {busy ? 'Saving…' : 'Confirm'}
        </button>
        <button type="button" className={buttonClass} onClick={onCancel} disabled={busy}>
          Cancel
        </button>
      </div>
    </form>
  );
}

/** Chooses which products are followed by batch, and by expiry date, with how long each keeps. */
function TrackingCard({ onSaved }: { onSaved: (words: string) => void }) {
  const uid = useId();
  const [product, setProduct] = useState<Choice | null>(null);
  const [tracking, setTracking] = useState<Choice | null>(null);
  const [shelf, setShelf] = useState('');
  const [near, setNear] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);

  const choose = async (c: Choice | null) => {
    setProduct(c);
    setNotice(null);
    if (c === null) return;
    const res = await attempt(productTrackingAction(c.id));
    if (res.ok && 'data' in res) {
      setTracking({ id: res.data.tracking, label: TRACKING_WORDS[res.data.tracking] });
      setShelf(res.data.shelfLifeDays === null ? '' : String(res.data.shelfLifeDays));
      setNear(res.data.nearExpiryDays === null ? '' : String(res.data.nearExpiryDays));
    } else
      setNotice({
        kind: 'error',
        text: 'error' in res ? res.error : 'Could not read the product.',
      });
  };

  const save = async () => {
    if (product === null || tracking === null || !isTrackingKind(tracking.id)) return;
    setBusy(true);
    setNotice(null);
    const res = await attempt(
      setProductTrackingAction(product.id, {
        tracking: tracking.id,
        shelfLifeDays: shelf,
        nearExpiryDays: near,
      }),
    );
    setBusy(false);
    if (res.ok && 'data' in res) {
      onSaved(
        res.data.converted > 0
          ? `${product.label} is saved. ${String(res.data.converted)} line${res.data.converted === 1 ? '' : 's'} of its stock went into the batch OPENING.`
          : `${product.label} is saved.`,
      );
    } else setNotice({ kind: 'error', text: 'error' in res ? res.error : 'Something went wrong.' });
  };

  return (
    <section className={`${cardClass} space-y-3`} aria-label="Follow a product by batch">
      <h3 className="text-sm font-bold text-fg-strong">Follow a product by batch</h3>
      <Message notice={notice} />
      <div className="grid gap-3 sm:grid-cols-4">
        <ChoicePicker
          label="Product"
          source="stock-products"
          choice={product}
          onChoice={(c) => void choose(c)}
          placeholder="Choose a product"
        />
        <ChoicePicker
          label="Followed"
          source="stock-tracking-kinds"
          choice={tracking}
          onChoice={setTracking}
          placeholder="Choose"
        />
        <Field
          id={`${uid}-shelf`}
          label="Keeps for (days)"
          hint="Fills in the expiry date from the day it was made."
        >
          <input
            id={`${uid}-shelf`}
            value={shelf}
            onChange={(e) => setShelf(e.target.value)}
            className={fieldClass}
            inputMode="numeric"
            autoComplete="off"
          />
        </Field>
        <Field id={`${uid}-near`} label="Near expiry from (days)" hint="Empty means 30.">
          <input
            id={`${uid}-near`}
            value={near}
            onChange={(e) => setNear(e.target.value)}
            className={fieldClass}
            inputMode="numeric"
            autoComplete="off"
          />
        </Field>
      </div>
      <button
        type="button"
        className={primaryClass}
        disabled={busy || product === null || tracking === null}
        onClick={() => void save()}
      >
        {busy ? 'Saving…' : 'Save'}
      </button>
    </section>
  );
}
