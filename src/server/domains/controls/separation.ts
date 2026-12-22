import type { DrizzleDb } from '@/server/db/drizzle/client';
import type { Separation, SeparationConcern } from '@/lib/separation';
import { and, eq } from 'drizzle-orm';
import { approvalWorkflows } from '@/server/db/drizzle/schema';
import { isRelaxed } from './controls';
import { stepOutlook } from './step-approval';

/**
 * What a screen needs to know about the step a person may take on a document they prepared: whether they prepared it, whether the company has allowed
 * the person who prepared it to take the step too, and where the approval workflow stands. It reads the same company controls and the same workflow
 * the service reads when the step is taken, so the screen offers exactly what the server will do.
 */
export async function separationOf(
  db: DrizzleDb,
  companyId: string,
  input: { concern: SeparationConcern; own: boolean; control?: string; allowed?: boolean; step?: string; documentId?: string; workflow?: Separation['workflow'] },
): Promise<Separation> {
  const allowed = input.allowed ?? (input.control === undefined ? false : await isRelaxed(db, companyId, input.control));
  let workflow: Separation['workflow'] = input.workflow ?? 'none';
  if (input.workflow === undefined && input.step !== undefined && input.documentId !== undefined) workflow = await stepOutlook(db, companyId, input.step, input.documentId);
  return { own: input.own, allowed, workflow, concern: input.concern };
}

/** Whether the company has a workflow switched on for this trigger, whatever its conditions: so a screen can say an approval workflow is set up. */
export async function workflowEnabled(db: DrizzleDb, companyId: string, trigger: string): Promise<boolean> {
  const [any] = await db.select({ id: approvalWorkflows.id }).from(approvalWorkflows).where(and(eq(approvalWorkflows.companyId, companyId), eq(approvalWorkflows.trigger, trigger), eq(approvalWorkflows.status, 'enabled'))).limit(1);
  return any !== undefined;
}
