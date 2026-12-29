'use client';

import { Tell } from '@/components/feedback/Tell';
import { useId, useState } from 'react';
import { createActivityAction, updateActivityAction } from '@/server/domains/crm/activity-actions';
import type { ActivityRow } from '@/server/domains/crm/activities';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { Modal } from '@/components/ui/Modal';
import { Field, attempt, buttonClass, fieldClass, primaryClass } from '@/components/ui/screen-kit';
import { ACTIVITY_KINDS, timeText, type ActivityKind } from '@/lib/crm-activities';
import type { Choice } from '@/lib/payment-options';

export interface ActivityLink {
  customerId?: string;
  customerName?: string;
  leadId?: string;
  opportunityId?: string;
  caseId?: string;
  /** What it is about, in words, shown above the form. */
  label?: string;
}

const startCustomer = (activity: ActivityRow | null, link: ActivityLink | undefined): Choice | null => {
  if (activity?.customerId !== null && activity?.customerId !== undefined) return { id: activity.customerId, label: activity.customerName ?? '' };
  return link?.customerId === undefined ? null : { id: link.customerId, label: link.customerName ?? '' };
};

/**
 * Makes or changes an activity. Opened from a lead, a deal or a case with that thing already named, or from My day with a customer to choose.
 * Only someone who may give work to others is offered another owner.
 */
export function ActivityDialog({ activity, link, wide, onClose, onSaved }: { activity: ActivityRow | null; link?: ActivityLink; wide: boolean; onClose: () => void; onSaved: (text: string) => void }) {
  const uid = useId();
  const [kind, setKind] = useState<Choice>({ id: activity?.kind ?? 'follow_up', label: ACTIVITY_KINDS[activity?.kind ?? 'follow_up'] });
  const [subject, setSubject] = useState(activity?.subject ?? '');
  const [notes, setNotes] = useState(activity?.notes ?? '');
  const [dueOn, setDueOn] = useState(activity?.dueOn ?? '');
  const [dueTime, setDueTime] = useState(timeText(activity?.dueMinute ?? null));
  const [duration, setDuration] = useState(activity?.durationMinutes === null || activity === null ? '' : String(activity.durationMinutes));
  const [repeat, setRepeat] = useState(activity?.repeatEveryDays === null || activity === null ? '' : String(activity.repeatEveryDays));
  const [customer, setCustomer] = useState<Choice | null>(startCustomer(activity, link));
  const [owner, setOwner] = useState<Choice | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fixedAbout = link?.leadId !== undefined || link?.opportunityId !== undefined || link?.caseId !== undefined || activity !== null;
  const save = async () => {
    setBusy(true);
    setError(null);
    const body = { kind: kind.id, subject, notes, dueOn, dueTime, durationMinutes: duration, repeatEveryDays: repeat, customerId: customer?.id ?? '', ownerId: owner?.id ?? '', leadId: activity?.leadId ?? link?.leadId ?? '', opportunityId: activity?.opportunityId ?? link?.opportunityId ?? '', caseId: activity?.caseId ?? link?.caseId ?? '' };
    const r = await attempt(activity === null ? createActivityAction(body) : updateActivityAction({ ...body, id: activity.id, expectedVersion: activity.version }));
    setBusy(false);
    if (r.ok) onSaved(activity === null ? 'The activity was added.' : 'The activity was saved.');
    else setError(r.error);
  };
  return (
    <Modal title={activity === null ? 'Add an activity' : 'Change the activity'} onClose={onClose} wide>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        {link?.label === undefined ? null : <p className="text-sm text-fg-muted">About {link.label}.</p>}
        <Tell kind="error" title={error} />
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <ChoicePicker label="Kind" source="crm-activity-kinds" choice={kind} onChoice={(c) => c !== null && setKind(c)} clearable={false} />
          <Field id={`${uid}-sub`} label="What to do"><input id={`${uid}-sub`} className={fieldClass} value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={200} autoComplete="off" /></Field>
          <Field id={`${uid}-day`} label="Day"><input id={`${uid}-day`} className={fieldClass} type="date" value={dueOn} onChange={(e) => setDueOn(e.target.value)} /></Field>
          <Field id={`${uid}-time`} label="Time" hint="Leave empty for any time that day."><input id={`${uid}-time`} className={fieldClass} type="time" value={dueTime} onChange={(e) => setDueTime(e.target.value)} /></Field>
          {fixedAbout ? null : <ChoicePicker label="Customer" source="trade-customers" choice={customer} onChoice={setCustomer} placeholder="Not about a customer" clearable />}
          <Field id={`${uid}-dur`} label="Takes (minutes)"><input id={`${uid}-dur`} className={`${fieldClass} text-right tabular-nums`} value={duration} onChange={(e) => setDuration(e.target.value)} inputMode="numeric" maxLength={4} autoComplete="off" /></Field>
          <Field id={`${uid}-rep`} label="Repeat after (days)" hint="Made again this many days after, when it is done."><input id={`${uid}-rep`} className={`${fieldClass} text-right tabular-nums`} value={repeat} onChange={(e) => setRepeat(e.target.value)} inputMode="numeric" maxLength={3} autoComplete="off" /></Field>
          {wide && activity === null ? <ChoicePicker label="For" source="crm-staff-people" choice={owner} onChoice={setOwner} placeholder="Me" clearable /> : null}
        </div>
        <Field id={`${uid}-notes`} label="Notes"><input id={`${uid}-notes`} className={fieldClass} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={2000} autoComplete="off" /></Field>
        <div className="flex flex-wrap gap-2">
          <button type="submit" className={primaryClass} disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
          <button type="button" className={buttonClass} onClick={onClose} disabled={busy}>Cancel</button>
        </div>
      </form>
    </Modal>
  );
}

export type { ActivityKind };
