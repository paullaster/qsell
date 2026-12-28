'use client';

import { use, useEffect, useId, useState } from 'react';
import { activityRulesAction, addActivityRuleAction, removeActivityRuleAction, setActivityRuleActiveAction } from '@/server/domains/crm/activity-actions';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { Chip, Field, LoadFailed, Message, attempt, buttonClass, cardClass, fieldClass, primaryClass, type Notice } from '@/components/ui/screen-kit';
import { ACTIVITY_KINDS, RULE_TRIGGERS } from '@/lib/crm-activities';
import type { Choice } from '@/lib/payment-options';

type Loaded = Extract<Awaited<ReturnType<typeof activityRulesAction>>, { ok: true }>['data'];

export function ActivityRulesPanel({ firstPromise }: { firstPromise: ReturnType<typeof activityRulesAction> }) {
  const res = use(firstPromise);
  return res.ok ? <Panel initial={res.data} /> : <LoadFailed error={res.error} />;
}

function Panel({ initial }: { initial: Loaded }) {
  const uid = useId();
  const [rules, setRules] = useState(initial);
  const [trigger, setTrigger] = useState<Choice | null>(null);
  const [kind, setKind] = useState<Choice | null>(null);
  const [subject, setSubject] = useState('');
  const [days, setDays] = useState('');
  const [notice, setNotice] = useState<Notice>(null);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    if (reload === 0) return;
    let current = true;
    void attempt(activityRulesAction()).then((r) => {
      if (current && r.ok) setRules(r.data);
    });
    return () => {
      current = false;
    };
  }, [reload]);
  const run = async (call: Promise<{ ok: boolean; error?: string }>, done: string, after?: () => void) => {
    setNotice(null);
    const r = await attempt(call);
    if (r.ok) {
      setNotice({ kind: 'ok', text: done });
      after?.();
      setReload((n) => n + 1);
    } else setNotice({ kind: 'error', text: 'error' in r && r.error !== undefined ? r.error : 'That did not work.' });
  };
  return (
    <section className={`${cardClass} space-y-3`} aria-label="Follow-up rules">
      <h2 className="text-base font-bold text-fg-strong">Follow-ups made for you</h2>
      <p className="text-sm text-fg-muted">When one of these happens, an activity is made for the person who owns it, due the number of days after. None are set up until you add them.</p>
      <Message notice={notice} />
      <ul className="space-y-1.5">
        {rules.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line px-3 py-2 text-sm">
            <span>{RULE_TRIGGERS[r.trigger]}: {ACTIVITY_KINDS[r.kind].toLowerCase()} “{r.subject}” after {r.daysAfter} {r.daysAfter === 1 ? 'day' : 'days'} {r.isActive ? null : <Chip tone="gray">Not used</Chip>}</span>
            <span className="flex gap-1.5">
              <button type="button" className={buttonClass} onClick={() => void run(setActivityRuleActiveAction({ id: r.id, active: !r.isActive }), r.isActive ? 'The rule is stopped.' : 'The rule is on again.')}>{r.isActive ? 'Stop using' : 'Use again'}</button>
              <button type="button" className={buttonClass} aria-label={`Remove the rule ${r.subject}`} onClick={() => void run(removeActivityRuleAction({ id: r.id }), 'The rule was removed.')}>Remove</button>
            </span>
          </li>
        ))}
      </ul>
      <form className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4" aria-label="Add a follow-up rule" onSubmit={(e) => { e.preventDefault(); void run(addActivityRuleAction({ trigger: trigger?.id ?? '', kind: kind?.id ?? '', subject, daysAfter: days }), 'The rule was added.', () => { setTrigger(null); setKind(null); setSubject(''); setDays(''); }); }}>
        <ChoicePicker label="When" source="crm-rule-triggers" choice={trigger} onChoice={setTrigger} placeholder="Choose" clearable={false} />
        <ChoicePicker label="Make a" source="crm-activity-kinds" choice={kind} onChoice={setKind} placeholder="Choose" clearable={false} />
        <Field id={`${uid}-s`} label="Saying"><input id={`${uid}-s`} className={fieldClass} value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={200} autoComplete="off" /></Field>
        <Field id={`${uid}-d`} label="Days after"><input id={`${uid}-d`} className={`${fieldClass} text-right tabular-nums`} value={days} onChange={(e) => setDays(e.target.value)} inputMode="numeric" maxLength={3} autoComplete="off" /></Field>
        <div className="sm:col-span-2 lg:col-span-4"><button type="submit" className={primaryClass}>Add the rule</button></div>
      </form>
    </section>
  );
}
