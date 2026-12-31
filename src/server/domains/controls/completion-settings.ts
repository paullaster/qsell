import { and, eq } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { approvalStepCompletion } from '@/server/db/drizzle/schema';
import { MODULE_LABELS } from '@/server/kernel/approvals/domain/triggers';
import { STEP_TRIGGERS, STEPS_DONE_ON_APPROVAL } from '@/server/kernel/approvals/domain/step-triggers';

export interface StepCompletionRow {
  step: string;
  label: string;
  module: string;
  /** When the approvers agree, the step is carried out for them. Off leaves it with a person. */
  on: boolean;
  /** Nobody has changed it: the shipped default applies. */
  isDefault: boolean;
}

/** The steps a company may choose to have carried out when the approvers agree (the shipped default for each is on). */
export const COMPLETABLE_STEPS: readonly string[] = STEPS_DONE_ON_APPROVAL;

/** Whether a step is carried out when it is approved: the company's own choice, else the shipped default. */
export async function completionOn(db: Pick<DrizzleDb, 'select'>, companyId: string, step: string): Promise<boolean> {
  if (!COMPLETABLE_STEPS.includes(step)) return false;
  const [row] = await db.select({ on: approvalStepCompletion.autoComplete }).from(approvalStepCompletion).where(and(eq(approvalStepCompletion.companyId, companyId), eq(approvalStepCompletion.stepCode, step)));
  return row?.on ?? true;
}

export async function listCompletion(db: Pick<DrizzleDb, 'select'>, companyId: string): Promise<StepCompletionRow[]> {
  const rows = await db.select().from(approvalStepCompletion).where(eq(approvalStepCompletion.companyId, companyId));
  const chosen = new Map(rows.map((r) => [r.stepCode, r.autoComplete]));
  return STEP_TRIGGERS.filter((t) => COMPLETABLE_STEPS.includes(t.code)).map((t) => ({
    step: t.code,
    label: t.label,
    module: MODULE_LABELS[t.module] ?? t.module,
    on: chosen.get(t.code) ?? true,
    isDefault: !chosen.has(t.code),
  }));
}

/** Records the company's choice for one step, with who made it and when. */
export async function setCompletion(db: Pick<DrizzleDb, 'insert'>, companyId: string, step: string, on: boolean, actorId: string): Promise<void> {
  if (!COMPLETABLE_STEPS.includes(step)) throw new Error('That step is not one that can be carried out on approval.');
  await db
    .insert(approvalStepCompletion)
    .values({ companyId, stepCode: step, autoComplete: on, updatedBy: actorId })
    .onConflictDoUpdate({ target: [approvalStepCompletion.companyId, approvalStepCompletion.stepCode], set: { autoComplete: on, updatedBy: actorId, updatedAt: new Date() } });
}
