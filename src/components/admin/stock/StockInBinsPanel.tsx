'use client';

import { useId, useState } from 'react';
import {
  binStockPageAction,
  moveBinStockAction,
  type BinLocationView,
} from '@/server/domains/stock/bin-actions';
import type { BinStockView } from '@/server/domains/stock/bin-stock';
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
import type { Choice } from '@/lib/payment-options';

/** What is in each bin of a location. Search by product to see where it is; by bin code to see what is in it. Stock can be moved between bins. */
export function StockInBinsPanel({
  location,
  canMove,
}: {
  location: BinLocationView;
  canMove: boolean;
}) {
  const uid = useId();
  const [query, setQuery] = useState('');
  const [moving, setMoving] = useState<BinStockView | null>(null);
  const [notice, setNotice] = useState<Notice>(null);

  const list = usePagedList<BinStockView, { query: string }>({
    load: (filters, cursor) => binStockPageAction(location.id, { ...filters, cursor }),
    filters: { query: query.trim() },
  });

  if (location.mode === 'off') {
    return (
      <p className="rounded-xl border border-dashed border-line p-6 text-center text-sm text-fg-muted">
        {location.code} is not using bins yet. Switch bins on in the Layout tab to see what is in
        each one.
      </p>
    );
  }

  return (
    <div className="space-y-4">
      <Message notice={notice} />
      {moving === null ? null : (
        <section className={`${cardClass} space-y-3`} aria-label={`Move ${moving.productName}`}>
          <h3 className="text-sm font-bold text-fg-strong">
            Move {moving.productName} out of <span className="font-mono">{moving.binCode}</span>
          </h3>
          <MoveForm
            key={moving.id}
            location={location}
            from={moving}
            onCancel={() => setMoving(null)}
            onMoved={(words) => {
              setMoving(null);
              setNotice({ kind: 'ok', text: words });
              list.reload();
            }}
          />
        </section>
      )}

      <div className="max-w-md">
        <label htmlFor={`${uid}-search`} className="sr-only">
          Find a product or a bin
        </label>
        <input
          id={`${uid}-search`}
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Find a product or a bin"
          className={fieldClass}
          autoComplete="off"
        />
      </div>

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

      <ul className="space-y-2" aria-label="Stock in bins">
        {list.rows.map((r) => (
          <li key={r.id} className="rounded-xl border border-line bg-surface-raised p-3 sm:p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-bold break-words text-fg-strong">
                  {r.productName}{' '}
                  <span className="font-mono text-[11px] font-normal text-fg-muted">{r.sku}</span>
                </p>
                <p className="mt-1 text-sm text-fg">
                  <span className="font-mono">
                    {r.binCode === 'UNASSIGNED' ? 'Unassigned' : r.binCode}
                  </span>
                  <span className="text-fg-muted"> · {String(r.onHand)}</span>
                  {r.unit === '' ? null : <span className="text-fg-muted"> · {r.unit}</span>}
                </p>
                <p className="mt-1.5 flex flex-wrap gap-1.5">
                  {r.unavailable ? <Chip tone="amber">Not for sale</Chip> : null}
                  {r.allocated > 0 ? (
                    <Chip tone="gray">{String(r.allocated)} held for picking</Chip>
                  ) : null}
                  {r.lotCode === null ? null : <Chip tone="gray">Batch {r.lotCode}</Chip>}
                  {r.expiresOn === null ? null : <Chip tone="gray">Expires {r.expiresOn}</Chip>}
                </p>
              </div>
              {canMove ? (
                <button
                  type="button"
                  className={buttonClass}
                  onClick={() => {
                    setNotice(null);
                    setMoving(r);
                  }}
                  aria-label={`Move ${r.productName} out of ${r.binCode}`}
                >
                  Move
                </button>
              ) : null}
            </div>
          </li>
        ))}
      </ul>

      {list.phase === 'idle' && list.rows.length === 0 ? (
        <p className="rounded-xl border border-dashed border-line p-6 text-center text-sm text-fg-muted">
          {query.trim() === '' ? 'No bin holds any stock yet.' : 'Nothing matches that.'}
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

function MoveForm({
  location,
  from,
  onCancel,
  onMoved,
}: {
  location: BinLocationView;
  from: BinStockView;
  onCancel: () => void;
  onMoved: (words: string) => void;
}) {
  const uid = useId();
  const free = from.onHand - from.allocated;
  const [to, setTo] = useState<Choice | null>(null);
  const [quantity, setQuantity] = useState(String(free));
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);

  const submit = async () => {
    setBusy(true);
    setNotice(null);
    const res = await attempt(
      moveBinStockAction(location.id, {
        productId: from.productId,
        fromBinId: from.binId,
        toBinId: to?.id,
        quantity,
        ...(from.lotId === null ? {} : { lotId: from.lotId }),
        note,
      }),
    );
    setBusy(false);
    if (res.ok)
      onMoved(
        `${quantity} of ${from.productName} moved from ${from.binCode} to ${to?.label ?? 'the other bin'}.`,
      );
    else setNotice({ kind: 'error', text: res.error });
  };

  return (
    <form
      className="space-y-3"
      aria-label="Move stock"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <Message notice={notice} />
      <div className="grid gap-3 sm:grid-cols-3">
        <ChoicePicker
          label="To bin"
          source="stock-bins"
          filters={{ location: location.id, for: 'putaway' }}
          choice={to}
          onChoice={setTo}
          placeholder="Choose a bin"
          required
        />
        <Field id={`${uid}-qty`} label="How much" hint={`Up to ${String(free)}${from.unit === '' ? '' : `, counted in ${from.unit}`}.`}>
          <input
            id={`${uid}-qty`}
            value={quantity}
            onChange={(e) => setQuantity(e.target.value)}
            className={fieldClass}
            inputMode="decimal"
            autoComplete="off"
          />
        </Field>
        <Field id={`${uid}-note`} label="Note (optional)">
          <input
            id={`${uid}-note`}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            className={fieldClass}
            maxLength={200}
            autoComplete="off"
          />
        </Field>
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={primaryClass} disabled={busy || to === null}>
          {busy ? 'Moving…' : 'Move'}
        </button>
        <button type="button" className={buttonClass} onClick={onCancel} disabled={busy}>
          Cancel
        </button>
      </div>
    </form>
  );
}
