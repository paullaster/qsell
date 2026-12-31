'use client';

import { SeparationNote } from '@/components/ui/SeparationNote';
import { RecallPanel } from '@/components/ui/RecallPanel';
import { separationState } from '@/lib/separation';
import { useWhen } from '@/components/business-time';
import Link from 'next/link';
import { use, useId, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  approveStockTransferAction,
  cancelStockTransferAction,
  receiveCountedAction,
  requestStockTransferAction,
  shipStockTransferAction,
  type stockTransferAction,
  type TransferDetail,
} from '@/server/domains/stock/transfer-actions';
import { TransferForm } from './TransferForm';
import { TransferLines } from './TransferLines';
import { TransferReceiving } from './TransferReceiving';
import { makeTransferPickListAction } from '@/server/domains/stock/task-actions';
import { Field, LoadFailed, Message, PageHeader, Chip, attempt, buttonClass, cardClass, fieldClass, primaryClass, type Notice } from '@/components/ui/screen-kit';
import { FEW_TRANSFER_LINES, TRANSFER_STATE_WORDS, isTransferState } from '@/lib/stock-documents';

const number = (text: string): number => (text.trim() === '' ? 0 : Number(text.trim()));

export function TransferDetailClient({ viewPromise }: { viewPromise: ReturnType<typeof stockTransferAction> }) {
  const res = use(viewPromise);
  return res.ok ? <Detail t={res.data} /> : <LoadFailed error={res.error} />;
}

type Quantities = Record<string, string>;

function Detail({ t }: { t: TransferDetail }) {
  const when = useWhen();
  const uid = useId();
  const router = useRouter();
  // Until it has been approved nothing has been sent, so the Sent column is not drawn.
  const sentShown = !(t.state === 'draft' || t.state === 'requested' || t.state === 'approved' || t.state === 'cancelled');
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const [reason, setReason] = useState('');
  // Only what the person has typed is kept; the rest follows the transfer as it stands, so a draft filled in after this page opened still shows its quantities.
  const [ship, setShip] = useState<Quantities>({});

  const words = isTransferState(t.state) ? TRANSFER_STATE_WORDS[t.state] : { label: t.state, tone: 'gray' as const };
  const onItsWay = t.state === 'shipped' || t.state === 'partly_received';
  const waitingToSend = t.state === 'requested' || t.state === 'approved';
  const many = t.lineCount > FEW_TRANSFER_LINES;
  const needsApprovalFirst = t.approvalRequired && t.state === 'requested';

  const pickList = async () => {
    setBusy(true);
    setNotice(null);
    const res = await attempt(makeTransferPickListAction(t.id));
    setBusy(false);
    if (!res.ok) {
      setNotice({ kind: 'error', text: res.error });
      return;
    }
    const first = res.data.lists[0];
    setNotice({ kind: first === undefined ? 'error' : 'ok', text: first === undefined ? `${t.fromLocation.code} does not work from job lists, so the system chooses the bins when the stock is sent.` : `${first.number} was made for ${String(first.tasks)} jobs.${first.short > 0 ? ` ${String(first.short)} line${first.short === 1 ? '' : 's'} could not be covered from the bins.` : ''}` });
  };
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

  return (
    <div className="w-full space-y-5">
      <PageHeader
        title={`Transfer ${t.number}`}
        intro={
          <span className="flex flex-wrap items-center gap-2">
            <Chip tone={words.tone}>{words.label}</Chip>
            <span>
              {t.fromLocation.code} · {t.fromLocation.name} → {t.toLocation.code} · {t.toLocation.name}
            </span>
          </span>
        }
        actions={
          <>
            <a href={`/api/admin/inventory/transfers/${t.id}/note?inline=1`} target="_blank" rel="noreferrer" className={primaryClass}>
              Print the note
            </a>
            <a href={`/api/admin/inventory/transfers/${t.id}/note`} className={buttonClass}>
              Download PDF
            </a>
            <Link href="/admin/inventory/transfers" className={buttonClass}>
              All transfers
            </Link>
          </>
        }
      />
      <Message notice={notice} />
      {t.note === '' ? null : <p className="text-sm text-fg">{t.note}</p>}

      {editing && t.may.request ? (
        <section className={`${cardClass} space-y-3`} aria-label="Change the transfer">
          <TransferForm
            draft={{ id: t.id, version: t.version, from: { id: t.fromLocation.id, label: `${t.fromLocation.code} · ${t.fromLocation.name}` }, to: { id: t.toLocation.id, label: `${t.toLocation.code} · ${t.toLocation.name}` }, note: t.note }}
            onCancel={() => setEditing(false)}
            onSaved={() => {
              setEditing(false);
              setNotice({ kind: 'ok', text: 'Saved.' });
              router.refresh();
            }}
          />
        </section>
      ) : null}

      {onItsWay && t.may.receive ? (
        <section aria-label="Count what arrived" className="space-y-2">
          <TransferReceiving
            key={`${t.state}-${String(t.version)}`}
            t={t}
            busy={busy}
            onRecord={(choice, reason) => void run(receiveCountedAction(t.id, choice, reason), choice === 'leave' ? `Recorded. The stock is now at ${t.toLocation.code}.` : 'Recorded and settled.')}
          />
        </section>
      ) : (
        <section aria-label="Products on the transfer" className="space-y-2">
          <h3 className="text-sm font-bold text-fg-strong">Products on the transfer</h3>
          <TransferLines key={`${t.state}-${String(t.version)}`} id={t.id} editable={t.state === 'draft' && t.may.request} moved={sentShown} from={{ id: t.fromLocation.id, label: t.fromLocation.name }} to={{ id: t.toLocation.id, label: t.toLocation.name }} />
        </section>
      )}

      {t.state === 'draft' && t.may.request ? (
        <section className={`${cardClass} flex flex-wrap items-center gap-2`} aria-label="Next steps">
          <button type="button" className={primaryClass} disabled={busy} onClick={() => void run(requestStockTransferAction(t.id), 'Asked for. It can be sent now.')}>
            Ask for this transfer
          </button>
          <button type="button" className={buttonClass} disabled={busy} onClick={() => setEditing(true)}>
            Change it
          </button>
        </section>
      ) : null}

      {needsApprovalFirst ? <RecallPanel kind="stock_transfer" documentId={t.id} /> : null}
      {needsApprovalFirst && t.may.approve ? (
        <section className={`${cardClass} space-y-2`} aria-label="Approval">
          <SeparationNote sep={t.separation} did="asked for this transfer" verb="approve" className="text-sm text-fg-muted" />
          {separationState(t.separation) === 'button' ? (
            <button type="button" className={primaryClass} disabled={busy} onClick={() => void run(approveStockTransferAction(t.id), 'Approved.')}>
              Approve
            </button>
          ) : null}
        </section>
      ) : null}
      {needsApprovalFirst && !t.may.approve ? <p className="text-sm text-fg-muted">It waits for a person allowed to approve transfers before it can be sent.</p> : null}

      {waitingToSend && !needsApprovalFirst && t.may.ship ? (
        <section className={`${cardClass} space-y-3`} aria-label="Send the stock">
          <h3 className="text-sm font-bold text-fg-strong">Send the stock</h3>
          <p className="text-xs text-fg-muted">The stock leaves {t.fromLocation.code} now and is on its way until it is received. Send less than was asked for if that is all you have.</p>
          {many ? (
            <p className="text-sm text-fg">All {t.lineCount.toLocaleString('en')} products are sent as asked for. To send less of some, change their quantities on the draft first.</p>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {t.lines.map((l) => (
                <Field key={l.id} id={`${uid}-ship-${l.id}`} label={`Send: ${l.productName}`} hint={`Asked for ${String(l.quantity)} ${l.unit}`.trim()}>
                  <input id={`${uid}-ship-${l.id}`} inputMode="decimal" value={ship[l.id] ?? String(l.quantity)} onChange={(e) => setShip((q) => ({ ...q, [l.id]: e.target.value }))} className={fieldClass} autoComplete="off" />
                </Field>
              ))}
            </div>
          )}
          <button type="button" className={buttonClass} disabled={busy} onClick={() => void pickList()}>
            Make the pick list
          </button>
          <button type="button" className={primaryClass} disabled={busy} onClick={() => void run(shipStockTransferAction(t.id, many ? undefined : t.lines.map((l) => ({ lineId: l.id, quantity: number(ship[l.id] ?? String(l.quantity)) }))), 'Sent. The stock is on its way.')}>
            Send the stock
          </button>
        </section>
      ) : null}

      {(t.state === 'draft' || waitingToSend) && t.may.request ? (
        <section className={`${cardClass} space-y-2`} aria-label="Cancel the transfer">
          <Field id={`${uid}-cancel`} label="Cancel this transfer" hint="Say why. A transfer cannot be cancelled once it is sent.">
            <input id={`${uid}-cancel`} value={reason} onChange={(e) => setReason(e.target.value)} className={fieldClass} autoComplete="off" maxLength={300} />
          </Field>
          <button type="button" className={buttonClass} disabled={busy} onClick={() => void run(cancelStockTransferAction(t.id, reason), 'Cancelled.')}>
            Cancel the transfer
          </button>
        </section>
      ) : null}
      {t.state === 'cancelled' && t.cancelReason !== null ? <p className="text-sm text-fg-muted">Cancelled: {t.cancelReason}</p> : null}

      <section aria-label="History" className="space-y-2">
        <h3 className="text-sm font-bold text-fg-strong">History</h3>
        <ol className="space-y-1.5">
          {t.steps.map((s) => (
            <li key={`${s.at}-${s.what}`} className="rounded-lg border border-line px-3 py-2 text-xs text-fg">
              <span className="font-semibold">{s.what}</span> by {s.by} · <time dateTime={s.at}>{when(s.at)}</time>
              {s.reason === null ? null : <span className="block text-fg-muted">{s.reason}</span>}
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
