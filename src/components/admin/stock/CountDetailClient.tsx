'use client';

import { useWhen } from '@/components/business-time';
import { RecallPanel } from '@/components/ui/RecallPanel';
import Link from 'next/link';
import { use, useId, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  approveStockCountAction,
  cancelStockCountAction,
  postStockCountAction,
  recordBinCountAction,
  recordSecondBinCountAction,
  recordStockCountAction,
  reopenStockCountAction,
  submitStockCountAction,
  type stockCountAction,
  type CountDetail,
} from '@/server/domains/stock/count-actions';
import type { BarcodeHit } from '@/lib/barcodes';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import {
  Field,
  LoadFailed,
  Message,
  PageHeader,
  Chip,
  attempt,
  buttonClass,
  cardClass,
  fieldClass,
  primaryClass,
  type Notice,
} from '@/components/ui/screen-kit';
import { COUNT_STATE_WORDS, isCountState } from '@/lib/stock-documents';
import { addScanned, scanTarget } from '@/lib/scan-lines';
import { ScanBox } from '@/components/admin/item-card/ScanBox';
import { figure } from '@/lib/item-card';
import { SeparationNote } from '@/components/ui/SeparationNote';
import { separationState } from '@/lib/separation';
import type { Choice } from '@/lib/payment-options';

const MODE_WORDS: Record<string, string> = {
  full: 'full count',
  cycle: 'cycle count',
  bin: 'count by bin',
};

const signed = (n: number): string => (n > 0 ? `+${String(n)}` : String(n));

export function CountDetailClient({
  viewPromise,
}: {
  viewPromise: ReturnType<typeof stockCountAction>;
}) {
  const res = use(viewPromise);
  return res.ok ? <Detail c={res.data} /> : <LoadFailed error={res.error} />;
}

function Detail({ c }: { c: CountDetail }) {
  const when = useWhen();
  const uid = useId();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const [reason, setReason] = useState('');
  // What is typed per product; only a figure that differs from the saved one is sent, so saving again does not re-stamp a line.
  // On a count that needs two people, whoever has not yet counted a line when someone else has is the second person. Each sees only their own figure.
  const [second, setSecond] = useState<boolean>(() => {
    if (!c.twoPerson) return false;
    if (c.lines.some((l) => l.secondById === c.viewerId)) return true;
    if (c.lines.some((l) => l.countedById === c.viewerId)) return false;
    return c.lines.some((l) => l.countedById !== null);
  });
  const mine = (l: (typeof c.lines)[number]): number | null => (second ? l.second : l.counted);
  const [typed, setTyped] = useState<Record<string, string>>(() =>
    Object.fromEntries(c.lines.map((l) => [l.id, (second ? l.second : l.counted) === null ? '' : String(second ? l.second : l.counted)])),
  );
  const [extra, setExtra] = useState<Choice | null>(null);
  const [extraQuantity, setExtraQuantity] = useState('');
  const [extraBin, setExtraBin] = useState<Choice | null>(null);
  const [extraLot, setExtraLot] = useState('');
  const [extraExpiry, setExtraExpiry] = useState('');
  const byBin = c.mode === 'bin';

  const words = isCountState(c.state)
    ? COUNT_STATE_WORDS[c.state]
    : { label: c.state, tone: 'gray' as const };
  const counting = c.state === 'counting';
  const review = c.state === 'counted' || c.state === 'approved';
  const open = counting || review;

  const run = async (call: Promise<{ ok: boolean; error?: string }>, success: string) => {
    setBusy(true);
    setNotice(null);
    const res = await attempt(call);
    setBusy(false);
    if (res.ok) {
      setNotice({ kind: 'ok', text: success });
      router.refresh();
    } else {
      setNotice({ kind: 'error', text: res.error ?? 'Something went wrong. Please try again.' });
    }
  };
  const changed = c.lines.flatMap((l) => {
    const text = (typed[l.id] ?? '').trim();
    const saved = mine(l) === null ? '' : String(mine(l));
    return text === saved || text === ''
      ? []
      : [
          {
            productId: l.productId,
            binId: l.binId,
            lotCode: l.lotCode,
            expiresOn: l.lotExpiresOn,
            quantity: Number(text),
          },
        ];
  });

  const addExtra = () => {
    if (!byBin) return recordStockCountAction(c.id, [{ productId: extra?.id ?? '', quantity: Number(extraQuantity.trim()) }]);
    const entry = [{ productId: extra?.id ?? '', binId: extraBin?.id ?? '', lotCode: extraLot, expiresOn: extraExpiry, quantity: Number(extraQuantity.trim()) }];
    return second ? recordSecondBinCountAction(c.id, entry) : recordBinCountAction(c.id, entry);
  };
  const saveFigures = () => {
    if (!byBin) return recordStockCountAction(c.id, changed.map((x) => ({ productId: x.productId, quantity: x.quantity })));
    return second ? recordSecondBinCountAction(c.id, changed) : recordBinCountAction(c.id, changed);
  };

  // A scan adds what the code stands for to the one line of that item: a carton code adds a whole carton in the base unit. An item
  // that is not on the sheet is offered as "another product", which the person confirms; an item on several lines (a bin each) is left
  // for the person to count on the line they mean.
  const scanned = (hit: BarcodeHit): string | null => {
    const target = scanTarget(c.lines, hit.productId);
    if (target.kind === 'one') {
      setTyped((t) => ({ ...t, [target.id]: addScanned(t[target.id] ?? '', hit.qtyPerBase) }));
      return `Counted ${figure(hit.qtyPerBase)} more of ${hit.name}${hit.unitCode === null ? '' : ` (one ${hit.unitCode})`}. Save the figures when you are done.`;
    }
    if (target.kind === 'many') return `${hit.name} is on ${String(target.count)} lines of this count, one for each bin. Count it on the line you mean.`;
    if (byBin) return `${hit.name} is not on this count. Add it below, with its bin.`;
    setExtra({ id: hit.productId, label: hit.name });
    setExtraQuantity(String(hit.qtyPerBase));
    return `${hit.name} is not on this count. It is filled in below: check the figure and add it.`;
  };

  return (
    <div className="w-full space-y-5">
      <PageHeader
        title={`Count ${c.number}`}
        intro={
          <span className="flex flex-wrap items-center gap-2">
            <Chip tone={words.tone}>{words.label}</Chip>
            <span>
              {c.location.code} · {c.location.name} · {MODE_WORDS[c.mode] ?? 'cycle count'}
              {c.scope === null ? '' : `, ${c.scope} only`}
              {c.blind ? ', blind' : ''}
            </span>
          </span>
        }
        actions={
          <Link href="/admin/inventory/counts" className={buttonClass}>
            All counts
          </Link>
        }
      />
      <Message notice={notice} />
      {c.note === '' ? null : <p className="text-sm text-fg">{c.note}</p>}
      {c.twoPerson ? (
        <section className={`${cardClass} space-y-2`} aria-label="Two people count this">
          <p className="text-sm text-fg">
            Two people count this, each on their own: you are counting as the <strong>{second ? 'second' : 'first'}</strong> person, and you will not see the other person&apos;s figures. It can be handed in once the two counts agree.
          </p>
          {counting && c.may.count && !c.lines.some((l) => l.countedById === c.viewerId || l.secondById === c.viewerId) ? (
            <button
              type="button"
              className={buttonClass}
              onClick={() => {
                setSecond(!second);
                setTyped({});
              }}
            >
              Count as the {second ? 'first' : 'second'} person instead
            </button>
          ) : null}
        </section>
      ) : null}
      {c.blind && counting && c.lines.every((l) => l.expected === null) ? (
        <p className="text-sm text-fg-muted">
          This is a blind count: what each product should hold is not shown while you count.
        </p>
      ) : null}

      <ul className="space-y-2" aria-label="Products in the count">
        {c.lines.map((l) => (
          <li key={l.id} className="rounded-xl border border-line bg-surface-raised p-3 sm:p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-bold break-words text-fg-strong">
                  {l.productName}
                  {l.binCode === null ? null : (
                    <span className="ml-2 font-mono text-xs font-normal text-fg-muted">
                      {l.binCode === 'UNASSIGNED' ? 'Unassigned' : l.binCode}
                    </span>
                  )}
                </p>
                {l.lotCode === null ? null : (
                  <p className="mt-0.5 text-xs text-fg">
                    Batch <span className="font-mono">{l.lotCode}</span>
                    {l.lotExpiresOn === null ? '' : ` · expires ${l.lotExpiresOn}`}
                  </p>
                )}
                <p className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-fg-muted">
                  {l.expected === null ? null : <span>Should hold {l.expected}</span>}
                  <span>Unit <span className="font-semibold text-fg">{l.unit}</span></span>
                  {l.movedSince === null || l.movedSince === 0 ? null : (
                    <span>Moved meanwhile {signed(l.movedSince)}</span>
                  )}
                  {l.countedAt === null ? null : (
                    <span>
                      Counted by {l.countedByName ?? 'someone'} at{' '}
                      <time dateTime={l.countedAt}>{when(l.countedAt)}</time>
                    </span>
                  )}
                </p>
              </div>
              {counting ? (
                <div className="w-32">
                  <label htmlFor={`${uid}-q-${l.id}`} className="sr-only">
                    {`Counted: ${l.productName}`}
                  </label>
                  <input
                    id={`${uid}-q-${l.id}`}
                    inputMode="decimal"
                    value={typed[l.id] ?? ''}
                    onChange={(e) => setTyped((q) => ({ ...q, [l.id]: e.target.value }))}
                    className={`${fieldClass} min-h-12 text-lg`}
                    autoComplete="off"
                    placeholder="Counted"
                  />
                </div>
              ) : (
                <div className="text-right text-sm">
                  <p className="font-semibold text-fg-strong">
                    {l.counted === null ? 'Not counted' : <>Counted <span className="tabular-nums">{String(l.counted)}</span> <span className="font-normal text-fg-muted">{l.unit}</span></>}
                  </p>
                  {l.variance === null ? null : (
                    <p
                      className={
                        l.variance === 0 ? 'text-fg-muted' : 'font-semibold text-amber-700'
                      }
                    >
                      {l.variance === 0 ? 'No difference' : `Difference ${signed(l.variance)}`}
                    </p>
                  )}
                </div>
              )}
            </div>
          </li>
        ))}
      </ul>

      {counting && c.may.count ? (
        <section className={`${cardClass} space-y-3`} aria-label="Enter the count">
          <ScanBox label="Scan an item to count it" disabled={busy} onHit={scanned} />
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={primaryClass}
              disabled={busy || changed.length === 0}
              onClick={() =>
                void run(
                  saveFigures(),
                  'Saved the figures you entered.',
                )
              }
            >
              {changed.length === 0
                ? 'Save counted figures'
                : `Save ${String(changed.length)} counted ${changed.length === 1 ? 'figure' : 'figures'}`}
            </button>
            <button
              type="button"
              className={buttonClass}
              disabled={busy || changed.length > 0}
              onClick={() =>
                void run(
                  submitStockCountAction(c.id),
                  'Handed in. The differences are shown below.',
                )
              }
            >
              Hand the count in
            </button>
          </div>
          {changed.length > 0 ? (
            <p className="text-xs text-fg-muted">
              Save the figures you entered before handing the count in.
            </p>
          ) : null}
          <fieldset className="space-y-2 border-t border-line pt-3">
            <legend className="text-xs font-semibold text-fg">
              Found something that is not on the list?
            </legend>
            <div
              className={
                byBin
                  ? 'grid grid-cols-1 items-end gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_7rem]'
                  : 'grid grid-cols-[minmax(0,1fr)_7rem] items-end gap-2'
              }
            >
              <ChoicePicker
                label="Another product"
                source="stock-products"
                choice={extra}
                onChoice={setExtra}
                placeholder="Search a product by name or SKU"
              />
              {byBin ? (
                <ChoicePicker
                  key={c.location.id}
                  label="Found in bin"
                  source="stock-count-bins"
                  filters={{ location: c.location.id }}
                  choice={extraBin}
                  onChoice={setExtraBin}
                  placeholder="Search a bin"
                />
              ) : null}
              <Field id={`${uid}-extra`} label="Counted">
                <input
                  id={`${uid}-extra`}
                  inputMode="decimal"
                  value={extraQuantity}
                  onChange={(e) => setExtraQuantity(e.target.value)}
                  className={fieldClass}
                  autoComplete="off"
                />
              </Field>
            </div>
            {byBin ? (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <Field id={`${uid}-lot`} label="Batch number (if it has one)">
                  <input
                    id={`${uid}-lot`}
                    value={extraLot}
                    onChange={(e) => setExtraLot(e.target.value)}
                    className={fieldClass}
                    autoComplete="off"
                    maxLength={40}
                  />
                </Field>
                <Field id={`${uid}-exp`} label="Expires on (if it has a date)">
                  <input
                    id={`${uid}-exp`}
                    type="date"
                    value={extraExpiry}
                    onChange={(e) => setExtraExpiry(e.target.value)}
                    className={fieldClass}
                  />
                </Field>
              </div>
            ) : null}
            <button
              type="button"
              className={buttonClass}
              disabled={
                busy ||
                extra === null ||
                extraQuantity.trim() === '' ||
                (byBin && extraBin === null)
              }
              onClick={() =>
                void run(addExtra(), 'Added to the count.')
              }
            >
              Add to the count
            </button>
          </fieldset>
        </section>
      ) : null}

      {review ? (
        <section className={`${cardClass} space-y-3`} aria-label="Review the differences">
          <p className="text-sm text-fg">
            The differences are worth <strong>{c.varianceValue.toFixed(2)}</strong>.{' '}
            {c.needsApproval && c.state === 'counted'
              ? 'That is more than can be posted without a second person agreeing, who took no part in the count.'
              : 'Posting changes the stock to what was counted.'}
          </p>
          {c.needsApproval && c.state === 'counted' ? <RecallPanel kind="stock_count" documentId={c.id} /> : null}
          <div className="flex flex-wrap gap-2">
            {c.needsApproval && c.state === 'counted' && c.may.approve ? <SeparationNote sep={c.separation} did="took part in this count" verb="approve" className="text-xs text-amber-700" /> : null}
            {c.needsApproval && c.state === 'counted' && c.may.approve && separationState(c.separation) === 'button' ? (
              <button
                type="button"
                className={primaryClass}
                disabled={busy}
                onClick={() => void run(approveStockCountAction(c.id), 'Approved.')}
              >
                Approve the differences
              </button>
            ) : null}
            {c.may.approve && !(c.needsApproval && c.state === 'counted') ? (
              <button
                type="button"
                className={primaryClass}
                disabled={busy}
                onClick={() =>
                  void run(postStockCountAction(c.id), 'Posted. The stock now matches the count.')
                }
              >
                Post the count
              </button>
            ) : null}
            {c.may.count && c.state === 'counted' ? (
              <button
                type="button"
                className={buttonClass}
                disabled={busy}
                onClick={() => void run(reopenStockCountAction(c.id), 'Sent back to counting.')}
              >
                Send back to counting
              </button>
            ) : null}
          </div>
          {c.may.approve ? null : (
            <p className="text-xs text-fg-muted">Someone who may approve counts posts it.</p>
          )}
        </section>
      ) : null}

      {open && c.may.count ? (
        <section className={`${cardClass} space-y-2`} aria-label="Cancel the count">
          <Field
            id={`${uid}-cancel`}
            label="Cancel this count"
            hint="Say why. Nothing changes in the stock."
          >
            <input
              id={`${uid}-cancel`}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className={fieldClass}
              autoComplete="off"
              maxLength={300}
            />
          </Field>
          <button
            type="button"
            className={buttonClass}
            disabled={busy}
            onClick={() => void run(cancelStockCountAction(c.id, reason), 'Cancelled.')}
          >
            Cancel the count
          </button>
        </section>
      ) : null}
      {c.state === 'cancelled' && c.cancelReason !== null ? (
        <p className="text-sm text-fg-muted">Cancelled: {c.cancelReason}</p>
      ) : null}

      <section aria-label="History" className="space-y-2">
        <h3 className="text-sm font-bold text-fg-strong">History</h3>
        <ol className="space-y-1.5">
          {c.steps.map((s) => (
            <li
              key={`${s.at}-${s.what}`}
              className="rounded-lg border border-line px-3 py-2 text-xs text-fg"
            >
              <span className="font-semibold">{s.what}</span> by {s.by} ·{' '}
              <time dateTime={s.at}>{when(s.at)}</time>
              {s.reason === null ? null : <span className="block text-fg-muted">{s.reason}</span>}
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
