'use client';

import { useId, useState } from 'react';
import { changeStockTransferHeaderAction, startStockTransferAction } from '@/server/domains/stock/transfer-actions';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { Field, Message, attempt, buttonClass, fieldClass, primaryClass, type Notice } from '@/components/ui/screen-kit';
import type { Choice } from '@/lib/payment-options';

export interface TransferDraft {
  id: string;
  version: number;
  from: Choice;
  to: Choice;
  note: string;
}

/**
 * The first step of a transfer, and the way to change it later: where the stock leaves from, where it is going, and a note. The products
 * are added afterwards on the transfer itself, a page at a time, so a transfer of a thousand products is as easy to make as one of three.
 */
export function TransferForm({ draft, onSaved, onCancel }: { draft: TransferDraft | null; onSaved: (id: string) => void; onCancel: () => void }) {
  const uid = useId();
  const [from, setFrom] = useState<Choice | null>(draft?.from ?? null);
  const [to, setTo] = useState<Choice | null>(draft?.to ?? null);
  const [note, setNote] = useState(draft?.note ?? '');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const saveWords = draft === null ? 'Start the transfer' : 'Save changes';

  const submit = async () => {
    setBusy(true);
    setNotice(null);
    const input = { fromLocationId: from?.id ?? '', toLocationId: to?.id ?? '', note };
    let id = draft?.id ?? '';
    let problem: string | null = null;
    if (draft === null) {
      const res = await attempt(startStockTransferAction(input));
      if (res.ok) id = res.data.id;
      else problem = res.error;
    } else {
      const res = await attempt(changeStockTransferHeaderAction(draft.id, draft.version, input));
      if (!res.ok) problem = res.error;
    }
    setBusy(false);
    if (problem !== null) setNotice({ kind: 'error', text: problem });
    else onSaved(id);
  };

  return (
    <form
      className="space-y-4"
      aria-label={draft === null ? 'New stock transfer' : 'Change stock transfer'}
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <Message notice={notice} />
      <div className="grid items-end gap-3 md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
        <ChoicePicker label="Send from" source="stock-locations" {...(to === null ? {} : { filters: { exclude: to.id } })} choice={from} onChoice={setFrom} placeholder="Where the stock is now" required />
        <button
          type="button"
          className={buttonClass}
          aria-label="Swap the two places"
          disabled={from === null && to === null}
          onClick={() => {
            setFrom(to);
            setTo(from);
          }}
        >
          ⇄ Swap
        </button>
        <ChoicePicker label="Send to" source="stock-locations" {...(from === null ? {} : { filters: { exclude: from.id } })} choice={to} onChoice={setTo} placeholder="Where it is going" required />
      </div>
      <Field id={`${uid}-note`} label="Note" hint="Optional: what the transfer is for.">
        <input id={`${uid}-note`} value={note} onChange={(e) => setNote(e.target.value)} className={fieldClass} autoComplete="off" maxLength={500} />
      </Field>
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={primaryClass} disabled={busy}>
          {busy ? 'Saving…' : saveWords}
        </button>
        <button type="button" className={buttonClass} onClick={onCancel} disabled={busy}>
          Cancel
        </button>
      </div>
    </form>
  );
}
