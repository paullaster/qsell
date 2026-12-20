'use client';

import { useId, useState } from 'react';
import { buttonClass, Field, fieldClass, primaryClass } from '@/components/ui/screen-kit';

const dangerButton =
  'inline-flex min-h-10 cursor-pointer items-center rounded-lg border border-red-500/40 px-4 text-sm font-semibold text-red-600 hover:bg-red-500/10 dark:text-red-400';

/**
 * A step that needs the person's own words (why it is sent back, cancelled or reversed): the button opens a small form in its place,
 * the reason is required, and "Keep it" puts everything back. The reason is never filled in for them.
 */
export function ReasonAction({
  label,
  ask,
  confirm,
  tone = 'quiet',
  busy,
  onDo,
}: {
  label: string;
  ask: string;
  confirm: string;
  tone?: 'quiet' | 'danger';
  busy: boolean;
  /** Resolves to whether it worked; the form closes only then. */
  onDo: (reason: string) => Promise<boolean>;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  if (!open) {
    return (
      <button type="button" className={tone === 'danger' ? dangerButton : buttonClass} disabled={busy} onClick={() => setOpen(true)}>
        {label}
      </button>
    );
  }
  const ready = reason.trim().length >= 3;
  return (
    <form
      className="flex w-full flex-wrap items-end gap-2 rounded-lg border border-line bg-surface p-3"
      aria-label={label}
      onSubmit={(e) => {
        e.preventDefault();
        if (ready)
          void onDo(reason.trim()).then((ok) => {
            if (ok) {
              setOpen(false);
              setReason('');
            }
          });
      }}
    >
      <div className="min-w-60 flex-1">
        <Field id={id} label={ask}>
          <input id={id} value={reason} onChange={(e) => setReason(e.target.value)} className={fieldClass} maxLength={500} autoComplete="off" />
        </Field>
      </div>
      <button type="submit" className={primaryClass} disabled={busy || !ready}>
        {confirm}
      </button>
      <button type="button" className={buttonClass} onClick={() => { setOpen(false); setReason(''); }}>
        Keep it
      </button>
    </form>
  );
}
