'use client';

import { useEffect, useState } from 'react';
import { setStepCompletionAction, stepCompletionAction } from '@/server/kernel/approvals/actions';
import type { StepCompletionRow } from '@/server/domains/controls/completion-settings';
import { attempt } from '@/components/ui/screen-kit';
import { cardClass, Notice, type Message } from './shared';

/**
 * Which approved steps carry themselves out. When the approvers agree, a step that is on is carried out in the name of the last approver (the posting is
 * made, the document is approved), so nobody presses it again; one that is off is left with a person. Each company chooses, and a change is recorded.
 */
export function StepCompletionCard() {
  const [rows, setRows] = useState<StepCompletionRow[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<Message>(null);

  useEffect(() => {
    let live = true;
    void stepCompletionAction().then((r) => {
      if (!live) return;
      if (r.ok) setRows(r.data);
      else setMessage({ kind: 'error', text: r.error });
    });
    return () => {
      live = false;
    };
  }, []);

  const change = async (step: string, on: boolean) => {
    setBusy(step);
    setMessage(null);
    const r = await attempt(setStepCompletionAction(step, on));
    setBusy(null);
    if (!r.ok) {
      setMessage({ kind: 'error', text: r.error });
      return;
    }
    setRows(r.data);
    setMessage({ kind: 'ok', text: on ? 'It will be carried out when approved.' : 'A person will carry it out after it is approved.' });
  };

  return (
    <section className={`${cardClass} space-y-3`} aria-label="Steps carried out when approved">
      <div>
        <h2 className="text-sm font-bold text-fg-strong">Carried out when approved</h2>
        <p className="text-sm text-fg-muted">When the approvers agree, a step that is on is done for them in the name of the last approver, so nobody presses it again. A step that is off is left with a person. Paying a vendor on approval is chosen for each payment method under Payments.</p>
      </div>
      <Notice message={message} />
      {rows === null ? null : (
        <ul className="divide-y divide-line" aria-label="Steps">
          {rows.map((r) => (
            <li key={r.step} className="flex flex-wrap items-center justify-between gap-3 py-2">
              <span className="min-w-0">
                <span className="block text-sm font-semibold text-fg-strong">{r.label}</span>
                <span className="block text-xs text-fg-muted">{r.module}{r.isDefault ? ' · the shipped setting' : ''}</span>
              </span>
              <span role="group" aria-label={`${r.label}: carried out when approved`} className="inline-flex overflow-hidden rounded-lg border border-line">
                {([true, false] as const).map((value) => (
                  <button
                    key={String(value)}
                    type="button"
                    aria-pressed={r.on === value}
                    disabled={busy !== null}
                    onClick={() => (r.on === value ? undefined : void change(r.step, value))}
                    className={`min-h-10 px-4 text-sm font-semibold ${r.on === value ? 'bg-indigo-600 text-white' : 'bg-surface text-fg hover:bg-hover'}`}
                  >
                    {value ? 'On' : 'Off'}
                  </button>
                ))}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
