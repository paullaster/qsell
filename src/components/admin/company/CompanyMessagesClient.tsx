'use client';

import { use, useId, useState, type ReactNode } from 'react';
import { Bell, Hourglass, Save } from 'lucide-react';
import { type companyMessagesAction, saveCompanyMessagesAction, type MessagesForm } from '@/server/domains/company/actions';
import { useFeedback } from '@/components/feedback/FeedbackProvider';
import { useRunAction } from '@/components/loading/useRunAction';
import { PendingButton } from '@/components/loading/PendingButton';
import { LoadFailed, Field, buttonClass, fieldClass, primaryClass } from '@/components/ui/screen-kit';
import { SegmentedChoice } from '@/components/ui/SegmentedChoice';
import {
  FEEDBACK_DENSITIES,
  FEEDBACK_LIMITS,
  FEEDBACK_POSITIONS,
  LOADING_LIMITS,
  type FeedbackPosition,
  type TimedKind,
} from '@/config/company-ui';
import { Section } from './fields';

const POSITION_LABEL: Record<FeedbackPosition, string> = {
  'top-left': 'Top left',
  'top-center': 'Top centre',
  'top-right': 'Top right',
  'bottom-left': 'Bottom left',
  'bottom-center': 'Bottom centre',
  'bottom-right': 'Bottom right',
};
const TIMED: { kind: TimedKind; label: string }[] = [
  { kind: 'success', label: 'Done' },
  { kind: 'info', label: 'Information' },
  { kind: 'warning', label: 'Warning' },
  { kind: 'error', label: 'Error' },
];

export function CompanyMessagesClient({ messagesPromise }: { messagesPromise: ReturnType<typeof companyMessagesAction> }) {
  const loaded = use(messagesPromise);
  if (!loaded.ok) return <LoadFailed error={loaded.error} />;
  return <MessagesScreen initial={loaded.data} />;
}

function NumberField({ label, hint, value, min, max, step, onChange }: { label: string; hint?: string; value: number; min: number; max: number; step: number; onChange: (value: number) => void }) {
  const id = useId();
  return (
    <Field id={id} label={label} hint={hint}>
      <input id={id} type="number" inputMode="numeric" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} className={fieldClass} />
    </Field>
  );
}

function Toggle({ label, hint, checked, onChange }: { label: string; hint?: string; checked: boolean; onChange: (value: boolean) => void }) {
  const id = useId();
  return (
    <div className="flex items-start gap-3">
      <input id={id} type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-1 h-5 w-5 rounded border-line" />
      <label htmlFor={id} className="text-sm text-fg">
        {label}
        {hint === undefined ? null : <span className="block text-xs text-fg-muted">{hint}</span>}
      </label>
    </div>
  );
}

function Row({ children }: { children: ReactNode }) {
  return <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">{children}</div>;
}

function MessagesScreen({ initial }: { initial: MessagesForm }) {
  const [form, setForm] = useState<MessagesForm>(initial);
  const { run, pending } = useRunAction();
  const feedback = useFeedback();
  const setFeedback = (patch: Partial<MessagesForm['feedback']>) => setForm((f) => ({ ...f, feedback: { ...f.feedback, ...patch } }));
  const setLoading = (patch: Partial<MessagesForm['loading']>) => setForm((f) => ({ ...f, loading: { ...f.loading, ...patch } }));
  const seconds = (ms: number) => (ms === 0 ? 0 : Math.round(ms / 100) / 10);

  const save = async (event: React.SyntheticEvent) => {
    event.preventDefault();
    const answer = await run(() => saveCompanyMessagesAction(form), { success: 'Message and loading settings saved', failure: 'Could not save the settings' });
    if (answer.ok) setForm(answer.data);
  };

  return (
    <form onSubmit={(e) => void save(e)} noValidate aria-label="Messages and loading" className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="flex items-center gap-2 text-xl font-bold text-fg-strong">
            <Bell className="h-5 w-5 text-indigo-600" aria-hidden="true" />
            Messages and loading
          </h2>
          <p className="mt-1 max-w-2xl text-sm text-fg-muted">Where messages appear, how long each kind stays, and when a loader is shown while something runs.</p>
        </div>
        <PendingButton type="submit" pending={pending} pendingLabel="Saving…" className={`${primaryClass} gap-2`}>
          <Save className="h-4 w-4" aria-hidden="true" />
          Save settings
        </PendingButton>
      </div>

      <Section title="Messages" icon={<Bell className="h-4 w-4 text-indigo-600" aria-hidden="true" />}>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <SegmentedChoice
            label="Where messages appear"
            value={form.feedback.position}
            options={FEEDBACK_POSITIONS.map((value) => ({ value, label: POSITION_LABEL[value] }))}
            onChange={(position) => setFeedback({ position })}
          />
          <SegmentedChoice
            label="Spacing"
            value={form.feedback.density}
            options={FEEDBACK_DENSITIES.map((value) => ({ value, label: value === 'compact' ? 'Compact' : 'Comfortable' }))}
            onChange={(density) => setFeedback({ density })}
          />
        </div>
        <Row>
          {TIMED.map(({ kind, label }) => (
            <NumberField
              key={kind}
              label={`${label}: seconds on screen`}
              hint={form.feedback.durationMs[kind] === 0 ? 'Stays until it is closed.' : undefined}
              value={seconds(form.feedback.durationMs[kind])}
              min={0}
              max={FEEDBACK_LIMITS.durationMs.max / 1000}
              step={0.5}
              onChange={(s) => setFeedback({ durationMs: { ...form.feedback.durationMs, [kind]: Math.round(s * 1000) } })}
            />
          ))}
        </Row>
        <p className="text-xs text-fg-muted">Enter 0 for a message that stays until it is closed. Anything else is between 1.5 and 60 seconds. A failure that stops the work always opens a dialog and stays.</p>
        <Row>
          <NumberField label="Messages at once" hint="The rest wait their turn." value={form.feedback.maxVisible} min={FEEDBACK_LIMITS.maxVisible.min} max={FEEDBACK_LIMITS.maxVisible.max} step={1} onChange={(maxVisible) => setFeedback({ maxVisible })} />
          <NumberField label="Past notifications kept" hint="Shown under the bell in the header." value={form.feedback.historySize} min={FEEDBACK_LIMITS.historySize.min} max={FEEDBACK_LIMITS.historySize.max} step={10} onChange={(historySize) => setFeedback({ historySize })} />
          <div className="flex flex-col justify-end gap-3 sm:col-span-2">
            <Toggle label="Play a short sound for a warning or an error" checked={form.feedback.sound} onChange={(sound) => setFeedback({ sound })} />
            <Toggle label="Vibrate a phone for a warning or an error" checked={form.feedback.vibrate} onChange={(vibrate) => setFeedback({ vibrate })} />
          </div>
        </Row>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-fg-muted">Show a sample, using the saved settings:</span>
          <button type="button" className={buttonClass} onClick={() => feedback.success('Order saved')}>Done</button>
          <button type="button" className={buttonClass} onClick={() => feedback.info('Stock was updated', 'Two items changed.')}>Information</button>
          <button type="button" className={buttonClass} onClick={() => feedback.warning('Credit limit nearly reached', 'The customer has used most of their limit.')}>Warning</button>
          <button type="button" className={buttonClass} onClick={() => feedback.error('Could not send the email', 'The mail server did not answer.')}>Error</button>
          <button type="button" className={buttonClass} onClick={() => feedback.fatal('Payment could not be completed', 'Nothing was charged.', { reference: 'SAMPLE-001' })}>Dialog</button>
        </div>
      </Section>

      <Section title="Loading" icon={<Hourglass className="h-4 w-4 text-indigo-600" aria-hidden="true" />}>
        <Row>
          <NumberField label="Show a loader after (milliseconds)" hint="Quicker work shows nothing." value={form.loading.delayMs} min={LOADING_LIMITS.delayMs.min} max={LOADING_LIMITS.delayMs.max} step={50} onChange={(delayMs) => setLoading({ delayMs })} />
          <NumberField label="Keep it on screen at least (milliseconds)" hint="So it does not flicker." value={form.loading.minVisibleMs} min={LOADING_LIMITS.minVisibleMs.min} max={LOADING_LIMITS.minVisibleMs.max} step={50} onChange={(minVisibleMs) => setLoading({ minVisibleMs })} />
          <div className="flex flex-col justify-end gap-3 sm:col-span-2">
            <Toggle label="Show the thin bar at the top while a page opens" checked={form.loading.topBar} onChange={(topBar) => setLoading({ topBar })} />
            <Toggle label="Show the loader over work that holds the screen" checked={form.loading.screenLoader} onChange={(screenLoader) => setLoading({ screenLoader })} />
          </div>
        </Row>
      </Section>
    </form>
  );
}
