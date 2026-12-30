import { and, desc, eq, sql } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { approvalEntries, approvalRequests, approvalStepUses, approvalWorkflows } from '@/server/db/drizzle/schema';
import { ApprovalError, type DocumentHandler } from '@/server/kernel/approvals/engine';
import { STEP_TITLE_COLUMN, STEP_TRIGGERS, STEPS_DONE_ON_APPROVAL, type StepTrigger } from '@/server/kernel/approvals/domain/step-triggers';
import { DOCUMENT_KINDS } from '@/server/kernel/numbering/document-kinds';
import { afterCommit } from '@/server/kernel/after-commit';
import { completionOn } from './completion-settings';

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
/** Carries out an "approve this document" step in the name of the person who approved it last; given by the wiring, which knows the services. */
export type StepCompleter = (input: { companyId: string; documentId: string; approverId: string }) => Promise<void>;

export function stepApprovalHandlers(db: DrizzleDb, complete: Readonly<Record<string, StepCompleter>> = {}): Record<string, DocumentHandler> {
  const none = () => Promise.resolve();
  const out: Record<string, DocumentHandler> = {};
  for (const def of STEP_TRIGGERS) {
    const done = STEPS_DONE_ON_APPROVAL.includes(def.code) ? complete[def.code] : undefined;
    out[def.documentKind] = {
      onReleased: done === undefined ? none : (documentId, tx) => {
        afterCommit(tx, async () => {
          const [last] = await db
            .select({ companyId: approvalRequests.companyId, approverId: approvalEntries.approverUserId })
            .from(approvalEntries)
            .innerJoin(approvalRequests, eq(approvalRequests.id, approvalEntries.requestId))
            .where(and(eq(approvalRequests.documentKind, def.documentKind), eq(approvalRequests.documentId, documentId), eq(approvalEntries.status, 'approved')))
            .orderBy(desc(approvalEntries.actedAt))
            .limit(1);
          if (last === undefined) return;
          // Carried out only where the company has it on for this step: a company that wants a person to press it turns it off.
          if (await completionOn(db, last.companyId, def.code)) await done({ companyId: last.companyId, documentId, approverId: last.approverId });
        });
        return Promise.resolve();
      },
      onRejected: none,
      onReopened: none,
      onCanceled: none,
      describe: async (id) => {
        const titleColumn = STEP_TITLE_COLUMN[def.code] ?? null;
        const pick = (column: string | null, name: string) => (column === null ? sql.raw(`NULL::text AS ${name}`) : sql`${sql.identifier(column)}::text AS ${sql.raw(name)}`);
        const [row] = await db.execute<{ a: string | null; b: string | null; t: string | null }>(sql`SELECT ${pick(def.numberColumn, 'a')}, ${pick(def.amountColumn, 'b')}, ${pick(titleColumn, 't')} FROM ${sql.identifier(def.table)} WHERE id::text = ${id}`);
        if (row === undefined) return null;
        const name = (DOCUMENT_KINDS as Record<string, { label: string } | undefined>)[def.documentKind]?.label ?? def.label;
        const lines: string[] = [];
        if (row.t !== null && row.t !== '') lines.push(row.t);
        if (row.b !== null && Number(row.b) !== 0) lines.push(`Amount ${Number(row.b).toLocaleString('en', { minimumFractionDigits: 2 })}.`);
        return { title: row.a === null || row.a === '' ? name : `${name} ${row.a}`, lines };
      },
    };
  }
  return out;
}

/**
 * Sends a document to the approvers at the moment it is sent for approval, so it is in their queue at once. With no workflow covering the step nothing
 * is asked and the company's own rule applies as before. Call it after the document's own change has been saved.
 */
export async function requestStep(db: DrizzleDb, input: StepInput): Promise<StepVia> {
  return await beginStep(db, input);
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

/**
 * The person who sent a document for approval takes it back, for as long as no approver has approved it. Closes the request waiting for it, inside the
 * caller's own transaction so the document changes state with it, and refuses in the approvers' words once the first approver has approved. Returns how
 * many requests were closed (0 when no workflow covered the document).
 */
export async function recallStep(tx: Tx, input: { companyId: string; step: string; documentId: string; actorId: string | null }): Promise<number> {
  if (input.actorId === null) throw new RecallRefused('Only the person who sent it can recall it.');
  const def = stepOf(input.step);
  const { getContainer } = await import('@/server/di/container');
  try {
    return await getContainer().approvals.recall(input.companyId, def.documentKind, input.documentId, { userId: input.actorId }, tx);
  } catch (error) {
    if (error instanceof ApprovalError) throw new RecallRefused(error.message);
    throw error;
  }
}

/** A recall the approval engine refused (not the sender's, or an approver has already approved): its words are for the person. */
export class RecallRefused extends Error {}

export interface StepStanding {
  /** What the screen should offer: `fixed` (no workflow covers it: the company's own rule and the Approve button), `waiting` (the approvers decide in their inbox) or `approved` (decided; the step is being carried out). */
  state: 'fixed' | 'waiting' | 'approved';
  /** The people whose answer is awaited, in the words of their names. */
  waitingOn: string[];
  /** The signed-in person has an entry to decide in the Approvals inbox. */
  decidesInInbox: boolean;
}

/** Where a document stands with the approvers, for its own screen, so the screen shows who is deciding instead of a button that cannot decide. */
export async function stepStanding(db: DrizzleDb, companyId: string, step: string, documentId: string, userId: string | null): Promise<StepStanding> {
  const outlook = await stepOutlook(db, companyId, step, documentId);
  if (outlook === 'none') return { state: 'fixed', waitingOn: [], decidesInInbox: false };
  // A workflow is set up for the step but nothing has been asked yet (the document was sent before it was set up): the Approve button asks it.
  if (outlook === 'covered') return { state: 'fixed', waitingOn: [], decidesInInbox: false };
  if (outlook === 'approved') return { state: 'approved', waitingOn: [], decidesInInbox: false };
  return await standingByKind(db, companyId, stepOf(step).documentKind, documentId, userId);
}

/** Who a document of an approval kind is waiting for, read from its pending request. */
export async function standingByKind(db: DrizzleDb, companyId: string, documentKind: string, documentId: string, userId: string | null): Promise<StepStanding> {
  const rows = await db.execute<{ approver: string; name: string; mine: boolean }>(sql`
    SELECT e.approver_user_id::text AS approver, coalesce(u.name, 'Someone') AS name, (${userId}::text IS NOT NULL AND (e.approver_user_id::text = ${userId} OR e.on_behalf_of_user_id::text = ${userId})) AS mine
    FROM approval_entries e
    JOIN approval_requests r ON r.id = e.request_id
    JOIN users u ON u.id = coalesce(e.on_behalf_of_user_id, e.approver_user_id)
    WHERE r.company_id = ${companyId}::uuid AND r.document_kind = ${documentKind} AND r.document_id = ${documentId} AND r.status = 'pending' AND e.status = 'open'`);
  // No request waiting means no workflow is deciding it (the company's own rule applies): nothing to say about approvers.
  if (rows.length === 0) return { state: 'fixed', waitingOn: [], decidesInInbox: false };
  return { state: 'waiting', waitingOn: [...new Set(rows.map((r) => r.name))], decidesInInbox: rows.some((r) => r.mine) };
}
