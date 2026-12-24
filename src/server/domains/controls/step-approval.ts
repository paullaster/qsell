import { and, desc, eq, sql } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { approvalRequests, approvalStepUses, approvalWorkflows } from '@/server/db/drizzle/schema';
import type { DocumentHandler } from '@/server/kernel/approvals/engine';
import { STEP_TRIGGERS, type StepTrigger } from '@/server/kernel/approvals/domain/step-triggers';

type Tx = Parameters<Parameters<DrizzleDb['transaction']>[0]>[0];

/** What a person is told when the step was sent to the approvers instead of being carried out. */
export const STEP_WAITING = 'Sent to the approvers. It goes ahead once they agree: they decide it in the Approvals inbox, and you carry the step out again afterwards.';

export interface StepInput {
  companyId: string;
  /** A trigger code from `step-triggers.ts`. */
  step: string;
  documentId: string;
  /** The person taking the step. A step taken by the system (no person) is not held. */
  actorId: string | null;
  branchId?: string | null;
}
export type StepVia = { state: 'fixed' } | { state: 'approved'; requestId: string } | { state: 'waiting' };

/** The document must belong to the company asking: tables that do not carry the company say it through the record they hang from. */
const ownedBy = (table: string, companyId: string) => {
  if (table === 'purchase_order_amendments') return sql`EXISTS (SELECT 1 FROM purchase_orders p WHERE p.id = ${sql.identifier(table)}.po_id AND p.company_id::text = ${companyId})`;
  if (table === 'vendor_bank_accounts') return sql`EXISTS (SELECT 1 FROM vendors v WHERE v.id = ${sql.identifier(table)}.vendor_id AND v.company_id::text = ${companyId})`;
  return sql`${sql.identifier(table)}.company_id::text = ${companyId}`;
};

const stepOf = (code: string): StepTrigger => {
  const s = STEP_TRIGGERS.find((x) => x.code === code);
  if (s === undefined) throw new Error(`Unknown approval step ${code}`);
  return s;
};

/**
 * Where a step that one person takes and another may decide meets the approval workflow. Where a workflow covers the step, nobody carries
 * it out on their own authority: the first attempt sends it to the approvers and says so, they decide in the Approvals inbox, and the next
 * attempt goes ahead, whoever makes it, using that approval once. Where no workflow covers it, `fixed` is answered and the company's own
 * rule for the step (its setting) applies as before. It runs in its own transaction so the request is kept even when the step is not carried out.
 */
export async function beginStep(db: DrizzleDb, input: StepInput): Promise<StepVia> {
  if (input.actorId === null) return { state: 'fixed' };
  const def = stepOf(input.step);
  const actorId = input.actorId;
  return await db.transaction(async (tx): Promise<StepVia> => {
    // Only a document in the state where the step can be taken is asked about; any other is left for the service to refuse in its own words.
    const [due] = await tx.execute<{ ok: number }>(sql`SELECT 1 AS ok FROM ${sql.identifier(def.table)} WHERE id::text = ${input.documentId} AND ${ownedBy(def.table, input.companyId)} AND (${sql.raw(def.ready)})`);
    if (due === undefined) return { state: 'fixed' };
    const rows = await tx
      .select({ id: approvalRequests.id, status: approvalRequests.status, used: approvalStepUses.requestId })
      .from(approvalRequests)
      .leftJoin(approvalStepUses, eq(approvalStepUses.requestId, approvalRequests.id))
      .where(and(eq(approvalRequests.companyId, input.companyId), eq(approvalRequests.documentKind, def.documentKind), eq(approvalRequests.documentId, input.documentId)))
      .orderBy(desc(approvalRequests.createdAt));
    if (rows.some((r) => r.status === 'pending')) return { state: 'waiting' };
    const unused = rows.find((r) => r.status === 'approved' && r.used === null);
    if (unused !== undefined) return { state: 'approved', requestId: unused.id };
    // With no workflow enabled for the step there is nothing to ask, and nothing is logged for it.
    const [any] = await tx.select({ id: approvalWorkflows.id }).from(approvalWorkflows).where(and(eq(approvalWorkflows.companyId, input.companyId), eq(approvalWorkflows.trigger, def.code), eq(approvalWorkflows.status, 'enabled'))).limit(1);
    if (any === undefined) return { state: 'fixed' };
    // A refusal sent the step back; asking again starts a new request and keeps the refused one as history.
    await tx.update(approvalRequests).set({ status: 'reopened' }).where(and(eq(approvalRequests.companyId, input.companyId), eq(approvalRequests.documentKind, def.documentKind), eq(approvalRequests.documentId, input.documentId), eq(approvalRequests.status, 'rejected')));
    let amount = 0;
    if (def.amountColumn !== null) {
      const [row] = await tx.execute<{ amount: string | null }>(sql`SELECT ${sql.identifier(def.amountColumn)}::text AS amount FROM ${sql.identifier(def.table)} WHERE id::text = ${input.documentId}`);
      amount = Number(row?.amount ?? '0');
    }
    const { getContainer } = await import('@/server/di/container');
    const outcome = await getContainer().approvals.submit({ companyId: input.companyId, trigger: def.code, documentId: input.documentId, branchId: input.branchId ?? null, requestedBy: actorId, amount: Number.isFinite(amount) ? amount : 0, snapshot: {} }, tx);
    if (!outcome.required) return { state: 'fixed' };
    if (!outcome.released) return { state: 'waiting' };
    const first = outcome.requests[0];
    return first === undefined ? { state: 'waiting' } : { state: 'approved', requestId: first.requestId };
  });
}

/** The approval is used up by the step it was given for. Inside the step's own transaction, so a step that fails leaves the approval to be used again. */
export async function consumeStep(tx: Tx, via: StepVia, actorId: string | null): Promise<void> {
  if (via.state !== 'approved') return;
  await tx.insert(approvalStepUses).values({ requestId: via.requestId, usedBy: actorId }).onConflictDoNothing();
}

/** Whether a step that is waiting should stop the caller: said in words by the caller's own error type. */
export const isWaiting = (via: StepVia): via is { state: 'waiting' } => via.state === 'waiting';

/**
 * How the engine holds and describes each step's document. The approval is a permission to carry the step out, kept until it is used, so a
 * release changes nothing on the document: the person takes the step again and the approval lets it through.
 */
export function stepApprovalHandlers(db: DrizzleDb): Record<string, DocumentHandler> {
  const none = () => Promise.resolve();
  const out: Record<string, DocumentHandler> = {};
  for (const def of STEP_TRIGGERS) {
    out[def.documentKind] = {
      onReleased: none,
      onRejected: none,
      onReopened: none,
      onCanceled: none,
      describe: async (id) => {
        const cols = [def.numberColumn, def.amountColumn].filter((c): c is string => c !== null);
        const select = cols.length === 0 ? sql`NULL::text AS a, NULL::text AS b` : sql`${def.numberColumn === null ? sql`NULL::text` : sql`${sql.identifier(def.numberColumn)}::text`} AS a, ${def.amountColumn === null ? sql`NULL::text` : sql`${sql.identifier(def.amountColumn)}::text`} AS b`;
        const [row] = await db.execute<{ a: string | null; b: string | null }>(sql`SELECT ${select} FROM ${sql.identifier(def.table)} WHERE id::text = ${id}`);
        if (row === undefined) return null;
        const title = row.a === null || row.a === '' ? `${def.label}.` : `${def.label}: ${row.a}.`;
        return { title, lines: row.b === null || Number(row.b) === 0 ? [] : [`Amount ${Number(row.b).toLocaleString('en-KE', { minimumFractionDigits: 2 })}.`] };
      },
    };
  }
  return out;
}

/** Begins a step and stops it, with the caller's own kind of error, when it was sent to the approvers instead. */
export async function gateStep(db: DrizzleDb, input: StepInput, fail: (message: string) => Error): Promise<Exclude<StepVia, { state: 'waiting' }>> {
  const via = await beginStep(db, input);
  if (via.state === 'waiting') throw fail(STEP_WAITING);
  return via;
}

/**
 * Where a step stands with the approval workflow, read without asking anything: `waiting` while the approvers decide, `approved` when they agreed and the
 * step has not used it yet, `covered` when a workflow is set up for the step and nothing has been asked, and `none` otherwise. The screen shows what the
 * server will do from this, so the two never disagree.
 */
export async function stepOutlook(db: DrizzleDb, companyId: string, step: string, documentId: string): Promise<'none' | 'covered' | 'waiting' | 'approved'> {
  const def = stepOf(step);
  const rows = await db
    .select({ status: approvalRequests.status, used: approvalStepUses.requestId })
    .from(approvalRequests)
    .leftJoin(approvalStepUses, eq(approvalStepUses.requestId, approvalRequests.id))
    .where(and(eq(approvalRequests.companyId, companyId), eq(approvalRequests.documentKind, def.documentKind), eq(approvalRequests.documentId, documentId)));
  if (rows.some((r) => r.status === 'pending')) return 'waiting';
  if (rows.some((r) => r.status === 'approved' && r.used === null)) return 'approved';
  const [any] = await db.select({ id: approvalWorkflows.id }).from(approvalWorkflows).where(and(eq(approvalWorkflows.companyId, companyId), eq(approvalWorkflows.trigger, def.code), eq(approvalWorkflows.status, 'enabled'))).limit(1);
  return any === undefined ? 'none' : 'covered';
}
