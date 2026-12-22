'use client';

import { useId, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createWorkflowAction } from '@/server/kernel/approvals/actions';
import { MODULE_LABELS, TRIGGERS } from '@/server/kernel/approvals/domain/triggers';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { attempt } from '@/components/ui/screen-kit';
import { RouteModal } from '@/components/admin/RouteModal';
import { newWorkflowPayload } from '@/lib/approval-forms';
import type { Choice } from '@/lib/payment-options';
import { Notice, PageHeader, buttonClass, cardClass, fieldClass, labelClass, primaryButtonClass, type Message } from './shared';

/** Where a new approval workflow is started: its name, when approval is asked for, and the branch. Its steps are designed next. */
export function NewWorkflowClient({ variant }: { variant: 'page' | 'modal' }) {
  const uid = useId();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message>(null);
  const [form, setForm] = useState({ code: '', name: '' });
  const [trigger, setTrigger] = useState<Choice | null>(null);
  const [branch, setBranch] = useState<Choice | null>(null);
  const chosen = TRIGGERS.find((t) => t.code === trigger?.id) ?? null;
  const leave = () => {
    if (variant === 'modal') router.back();
    else router.push('/admin/settings/approvals/workflows');
  };

  const create = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    const checked = newWorkflowPayload(form, trigger?.id ?? null, branch?.id ?? null);
    if (!checked.ok) {
      setMessage({ kind: 'error', text: checked.error });
      return;
    }
    setBusy(true);
    setMessage(null);
    const res = await attempt(createWorkflowAction(checked.payload));
    setBusy(false);
    if (!res.ok) {
      setMessage({ kind: 'error', text: res.error });
      return;
    }
    router.replace(`/admin/settings/approvals/workflows/${res.data.id}`);
  };

  const body = (
    <form onSubmit={(e) => void create(e)} aria-label="New workflow" className="space-y-5">
      <Notice message={message} />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor={`${uid}-n`} className={labelClass}>
              Name
            </label>
            <input id={`${uid}-n`} required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className={fieldClass} placeholder="Large discounts" autoComplete="off" />
          </div>
          <div>
            <label htmlFor={`${uid}-c`} className={labelClass}>
              Code
            </label>
            <input
              id={`${uid}-c`}
              required
              value={form.code}
              onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })}
              className={`${fieldClass} font-mono`}
              placeholder="SO-DISCOUNT"
              pattern="[A-Za-z0-9][A-Za-z0-9_\-]{0,39}"
              title="Letters, numbers, - and _"
              autoComplete="off"
            />
          </div>
          <div className="sm:col-span-2">
            <ChoicePicker label="When is approval asked for?" source="approval-triggers" choice={trigger} onChoice={setTrigger} placeholder="Choose a situation…" required />
          </div>
          <div className="sm:col-span-2">
            <ChoicePicker label="Branch" source="approval-branches" choice={branch} onChoice={setBranch} placeholder="All branches" />
          </div>
        </div>
        <aside aria-label="About this workflow" className="rounded-xl border border-border bg-surface-muted p-4 text-sm text-fg">
          {chosen === null ? (
            <p className="text-fg-muted">Choose the situation first. What a workflow can look at, to decide whether approval is needed, depends on it.</p>
          ) : (
            <div className="space-y-3">
              <p>
                <span className="font-semibold text-fg-strong">{chosen.label}</span>
                <span className="text-fg-muted"> · {MODULE_LABELS[chosen.module] ?? chosen.module}</span>
              </p>
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-fg-muted">Conditions can use</p>
                <ul className="mt-1 grid gap-x-4 gap-y-0.5 sm:grid-cols-2">
                  {chosen.fields.map((f) => (
                    <li key={f.path} className="text-sm">
                      {f.label}
                    </li>
                  ))}
                </ul>
              </div>
              <p className="text-fg-muted">Next you add the steps, who approves each one, and publish it. Nothing is asked until it is published.</p>
            </div>
          )}
        </aside>
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={primaryButtonClass} disabled={busy}>
          {busy ? 'Creating…' : 'Create and design'}
        </button>
        <button type="button" className={buttonClass} onClick={leave}>
          Cancel
        </button>
      </div>
    </form>
  );

  if (variant === 'modal') {
    return (
      <RouteModal title="New approval workflow" onClose={() => router.back()} wide>
        {body}
      </RouteModal>
    );
  }
  return (
    <div className="w-full space-y-6">
      <PageHeader title="New approval workflow">Say when approval is asked for. You design the steps next.</PageHeader>
      <div className={cardClass}>{body}</div>
    </div>
  );
}
