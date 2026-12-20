'use client';

import { useRouter } from 'next/navigation';
import { useId, useState } from 'react';
import { removeVoucherDocumentAction } from '@/server/domains/vendors/payment-actions';
import { InlineConfirm } from '@/components/ui/InlineConfirm';
import { Field, Message, attempt, buttonClass, cardClass, fieldClass, primaryClass, type Notice } from '@/components/ui/screen-kit';
import { useWhen } from '@/components/business-time';

export interface VoucherDocument {
  id: string;
  fileName: string;
  note: string | null;
  by: string | null;
  mine: boolean;
  at: string;
  url: string | null;
}

/** The invoice copy, receipts and bank slips kept with a voucher. Added by whoever may write vouchers; taken off only before approval, by whoever added it. */
export function VoucherDocuments({ voucherId, documents, canAdd, canRemove }: { voucherId: string; documents: readonly VoucherDocument[]; canAdd: boolean; canRemove: boolean }) {
  const uid = useId();
  const router = useRouter();
  const when = useWhen();
  const [file, setFile] = useState<File | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);

  const upload = async () => {
    if (file === null) return;
    setBusy(true);
    setNotice(null);
    const form = new FormData();
    form.set('file', file);
    form.set('voucherId', voucherId);
    if (note.trim() !== '') form.set('note', note.trim());
    try {
      const res = await fetch('/api/admin/payment-vouchers/evidence', { method: 'POST', body: form });
      const body = (await res.json()) as { ok: boolean; error?: string };
      if (!body.ok) {
        setNotice({ kind: 'error', text: body.error ?? 'The document could not be saved.' });
      } else {
        setFile(null);
        setNote('');
        setNotice({ kind: 'ok', text: 'The document is kept with this voucher.' });
        router.refresh();
      }
    } catch {
      setNotice({ kind: 'error', text: 'The document could not be saved. Check your connection and try again.' });
    }
    setBusy(false);
  };

  return (
    <section className={`${cardClass} space-y-3`} aria-label="Supporting documents">
      <h3 className="text-sm font-bold text-fg-strong">Supporting documents</h3>
      <Message notice={notice} />
      {documents.length === 0 ? <p className="text-sm text-fg-muted">Nothing is kept with this voucher yet. Add the invoice copy, a receipt or the bank slip.</p> : (
        <ul className="divide-y divide-line text-sm" aria-label="Documents">
          {documents.map((d) => (
            <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span className="min-w-0">
                {d.url === null ? <span className="font-semibold text-fg-strong">{d.fileName}</span> : <a href={d.url} target="_blank" rel="noreferrer" className="font-semibold text-indigo-600 hover:underline dark:text-indigo-400">{d.fileName}</a>}
                {d.note === null ? null : <span className="block text-xs text-fg-muted">{d.note}</span>}
                <span className="block text-xs text-fg-muted">{d.by ?? 'Someone'} · {when(d.at)}</span>
              </span>
              {canRemove && d.mine ? <InlineConfirm label={`Take ${d.fileName} off`} action="Take off" confirm="Yes, take it off" onConfirm={() => void attempt(removeVoucherDocumentAction(voucherId, d.id)).then((r) => { if (r.ok) router.refresh(); else setNotice({ kind: 'error', text: r.error }); })} /> : null}
            </li>
          ))}
        </ul>
      )}
      {canAdd ? (
        <form className="grid grid-cols-1 items-end gap-3 border-t border-line pt-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_auto]" aria-label="Add a document" onSubmit={(e) => { e.preventDefault(); void upload(); }}>
          <Field id={`${uid}-f`} label="Photo or scan"><input id={`${uid}-f`} type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className={fieldClass} /></Field>
          <Field id={`${uid}-n`} label="What it is (optional)"><input id={`${uid}-n`} value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} className={fieldClass} autoComplete="off" /></Field>
          <button type="submit" className={file === null ? buttonClass : primaryClass} disabled={busy || file === null}>{busy ? 'Saving…' : 'Add document'}</button>
        </form>
      ) : null}
    </section>
  );
}
