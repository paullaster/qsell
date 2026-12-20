'use client';

import Link from 'next/link';
import { approveAdvanceDocAction, cancelAdvanceDocAction, sendBackAdvanceDocAction, submitAdvanceDocAction } from '@/server/domains/finance/advances/advance-actions';
import { ACTION_LABEL, actionsFor, type ActionFacts, type AdvanceAction, type Can } from '@/lib/advance-payment';
import { ReasonAction } from '@/components/ui/ReasonAction';
import { buttonClass, primaryClass } from '@/components/ui/screen-kit';

type StepName = 'submit' | 'approve' | 'send_back' | 'cancel';

/** Takes one of the four steps that need nothing more than a reason. */
export function runStep(id: string, step: StepName, reason: string) {
  if (step === 'submit') return submitAdvanceDocAction(id);
  if (step === 'approve') return approveAdvanceDocAction(id);
  if (step === 'send_back') return sendBackAdvanceDocAction(id, reason);
  return cancelAdvanceDocAction(id, reason);
}

/** What is said once a step has gone through. */
export const STEP_DONE: Record<StepName, string> = { submit: 'Sent for approval.', approve: 'Approved.', send_back: 'Sent back.', cancel: 'Cancelled.' };

/** What happens when a step is taken: it resolves to whether it worked, so a form that asked for a reason closes only then. */
export type TakeStep = (id: string, step: 'submit' | 'approve' | 'send_back' | 'cancel', reason: string) => Promise<boolean>;

/**
 * The steps one person may take on one advance, and only those: Send for approval, Approve, Send back and Cancel are taken here. Pay,
 * Record recovery and Write off need more than a click (a way of paying, an account, a reason), so on a list they open the advance, where
 * the page asks for it; on the advance's own page the page does that itself.
 */
export function AdvanceSteps({ id, facts, can, me, busy, onStep, onPage = false }: { id: string; facts: ActionFacts; can: Can; me: string | null; busy: boolean; onStep: TakeStep; onPage?: boolean }) {
  const actions = actionsFor(facts, can, me);
  if (actions.length === 0) return null;
  const go = (a: AdvanceAction) => `/admin/finance/advances/${id}?do=${a}`;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {actions.map((a) => {
        if (a === 'submit') return <button key={a} type="button" className={primaryClass} disabled={busy} onClick={() => void onStep(id, 'submit', '')}>{ACTION_LABEL[a]}</button>;
        if (a === 'approve') return <button key={a} type="button" className={primaryClass} disabled={busy} onClick={() => void onStep(id, 'approve', '')}>{ACTION_LABEL[a]}</button>;
        if (a === 'send_back') return <ReasonAction key={a} label={ACTION_LABEL[a]} ask="Why is it sent back?" confirm="Send it back" busy={busy} onDo={async (reason) => await onStep(id, 'send_back', reason)} />;
        if (a === 'cancel') return <ReasonAction key={a} label={ACTION_LABEL[a]} ask="Why is it cancelled?" confirm="Cancel the advance" tone="danger" busy={busy} onDo={async (reason) => await onStep(id, 'cancel', reason)} />;
        if (onPage) return null;
        return <Link key={a} href={go(a)} className={a === 'pay' ? primaryClass : buttonClass}>{ACTION_LABEL[a]}</Link>;
      })}
    </div>
  );
}
