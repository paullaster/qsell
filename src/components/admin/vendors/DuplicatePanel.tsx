'use client';

import { LiveRegion } from '@/components/feedback/LiveRegion';
import { useId, useState } from 'react';
import { Field, buttonClass, fieldClass, primaryClass } from '@/components/ui/screen-kit';

/**
 * Shown when a payment looks like one already made. It says which, in words. A person allowed to send it regardless gives their reason
 * here; everyone else is told to check the earlier payment, and sends nothing.
 */
export function DuplicatePanel({ message, canOverride, busy, onSend, onKeep }: { message: string; canOverride: boolean; busy: boolean; onSend: (reason: string) => void; onKeep: () => void }) {
  const id = useId();
  const [reason, setReason] = useState('');
  const ready = reason.trim().length >= 3;
  return (
    <LiveRegion as="div" kind="alert" className="space-y-3 rounded-xl border border-amber-500/40 bg-amber-500/5 p-4">
      <p className="text-sm text-fg">{message}</p>
      {canOverride ? (
        <form className="flex flex-wrap items-end gap-2" aria-label="Send it anyway" onSubmit={(e) => { e.preventDefault(); if (ready) onSend(reason.trim()); }}>
          <div className="min-w-60 flex-1"><Field id={id} label="Why is this a second payment?"><input id={id} value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} className={fieldClass} autoComplete="off" /></Field></div>
          <button type="submit" className={primaryClass} disabled={busy || !ready}>Send it anyway</button>
          <button type="button" className={buttonClass} onClick={onKeep}>Keep it as a draft</button>
        </form>
      ) : (
        <button type="button" className={buttonClass} onClick={onKeep}>Keep it as a draft</button>
      )}
    </LiveRegion>
  );
}
