import { and, desc, eq, sql } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { kernelOutbox, kernelOutboxDeliveries } from '@/server/db/drizzle/schema';

/** Anything with `.insert`, so an event is written in the caller's own transaction. */
export type OutboxWriter = Pick<DrizzleDb, 'insert'>;

export interface OutboxEvent {
  companyId: string;
  /** `domain.happened`, for example `crm.deal_won`. */
  eventType: string;
  subjectType: string;
  subjectId: string;
  payload?: Record<string, unknown>;
  /** The caller's own key. The same key for the same company is taken once, so a repeated write is harmless. */
  idempotencyKey?: string;
}

/**
 * Writes an event in the caller's transaction, so the change and the event are both kept or both lost. Returns false when the
 * same idempotency key was already taken.
 */
export async function emitEvent(writer: OutboxWriter, e: OutboxEvent): Promise<boolean> {
  const rows = await writer
    .insert(kernelOutbox)
    .values({
      companyId: e.companyId,
      eventType: e.eventType,
      subjectType: e.subjectType,
      subjectId: e.subjectId,
      payload: e.payload ?? {},
      idempotencyKey: e.idempotencyKey ?? null,
    })
    .onConflictDoNothing()
    .returning({ id: kernelOutbox.id });
  return rows.length > 0;
}

export interface DeliveredEvent {
  id: number;
  companyId: string;
  eventType: string;
  subjectType: string;
  subjectId: string;
  payload: Record<string, unknown>;
  attempts: number;
}

/** One reader of events. It must be safe to run again for the same event: it may be called twice after a crash. */
export type EventHandler = (event: DeliveredEvent, db: DrizzleDb) => Promise<void>;

interface Registered {
  name: string;
  /** An exact type, or a prefix ending in `*` (`crm.*`). */
  match: string;
  run: EventHandler;
}

const registry: Registered[] = [];

/** Names a reader of events. A name is taken once; naming it again replaces it (so a module can be loaded twice). */
export function registerEventHandler(name: string, match: string, run: EventHandler): void {
  const at = registry.findIndex((r) => r.name === name);
  const entry = { name, match, run };
  if (at >= 0) registry[at] = entry;
  else registry.push(entry);
}

export function handlersFor(eventType: string): readonly Registered[] {
  return registry.filter((r) => (r.match.endsWith('*') ? eventType.startsWith(r.match.slice(0, -1)) : r.match === eventType));
}

/** For tests only: forget every registered reader. */
export function clearEventHandlers(): void {
  registry.length = 0;
}

export interface DispatchOptions {
  /** The most events one company has taken in one round, so a company with a million waiting cannot starve the rest. */
  perCompany?: number;
  /** The most events taken in one round. */
  limit?: number;
  maxAttempts?: number;
  /** The wait after the first failure, in seconds; each further failure doubles it. */
  backoffSeconds?: number;
  now?: Date;
}

export interface DispatchResult {
  taken: number;
  done: number;
  failed: number;
  dead: number;
}

/** The wait before try number `attempts` (1 is the first retry): it doubles each time, up to a day. */
export function backoffFor(attempts: number, baseSeconds: number): number {
  return Math.min(baseSeconds * 2 ** Math.max(0, attempts - 1), 86_400);
}

/**
 * Takes a fair round of due events (at most `perCompany` from each company, oldest first, at most `limit` in all) and hands each to
 * its readers. Each event is its own transaction and is locked with SKIP LOCKED, so several workers can run together and none takes
 * an event another holds. A reader that fails leaves the event for a later try with a growing wait; readers that finished are not run
 * again; after `maxAttempts` the event is marked dead and kept for a person to look at.
 */
export async function dispatchOutbox(db: DrizzleDb, options: DispatchOptions = {}): Promise<DispatchResult> {
  const perCompany = options.perCompany ?? 50;
  const limit = options.limit ?? 500;
  const maxAttempts = options.maxAttempts ?? 8;
  const backoff = options.backoffSeconds ?? 30;
  const now = options.now ?? new Date();
  const due = await db.execute<{ id: string }>(sql`
    SELECT id FROM (
      SELECT id, row_number() OVER (PARTITION BY company_id ORDER BY id) AS n
      FROM kernel_outbox WHERE status = 'pending' AND next_attempt_at <= ${now.toISOString()}::timestamptz
    ) q
    WHERE n <= ${perCompany}
    ORDER BY n, id
    LIMIT ${limit}`);
  const result: DispatchResult = { taken: 0, done: 0, failed: 0, dead: 0 };
  for (const { id } of due) {
    const outcome = await db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(kernelOutbox)
        .where(and(eq(kernelOutbox.id, Number(id)), eq(kernelOutbox.status, 'pending')))
        .for('update', { skipLocked: true });
      if (row === undefined) return 'skipped' as const;
      const finished = new Set(
        (await tx.select({ handler: kernelOutboxDeliveries.handler }).from(kernelOutboxDeliveries).where(eq(kernelOutboxDeliveries.outboxId, row.id))).map((d) => d.handler),
      );
      const event: DeliveredEvent = { id: row.id, companyId: row.companyId, eventType: row.eventType, subjectType: row.subjectType, subjectId: row.subjectId, payload: row.payload, attempts: row.attempts };
      let failure: string | null = null;
      for (const h of handlersFor(row.eventType)) {
        if (finished.has(h.name)) continue;
        try {
          await tx.transaction(async (inner) => {
            await h.run(event, inner as unknown as DrizzleDb);
            await inner.insert(kernelOutboxDeliveries).values({ outboxId: row.id, handler: h.name }).onConflictDoNothing();
          });
        } catch (error) {
          failure = `${h.name}: ${error instanceof Error ? error.message : String(error)}`.slice(0, 1000);
          break;
        }
      }
      if (failure === null) {
        await tx.update(kernelOutbox).set({ status: 'done', doneAt: now, lastError: null }).where(eq(kernelOutbox.id, row.id));
        return 'done' as const;
      }
      const attempts = row.attempts + 1;
      if (attempts >= maxAttempts) {
        await tx.update(kernelOutbox).set({ status: 'dead', attempts, lastError: failure }).where(eq(kernelOutbox.id, row.id));
        return 'dead' as const;
      }
      const next = new Date(now.getTime() + backoffFor(attempts, backoff) * 1000);
      await tx.update(kernelOutbox).set({ attempts, lastError: failure, nextAttemptAt: next }).where(eq(kernelOutbox.id, row.id));
      return 'failed' as const;
    });
    if (outcome === 'skipped') continue;
    result.taken += 1;
    result[outcome] += 1;
  }
  return result;
}

export interface OutboxFigures {
  pending: number;
  dead: number;
  oldestPendingSeconds: number | null;
}

/** What waits for a company, for the operations screen: how many, how many gave up, and how long the oldest has waited. */
export async function outboxFigures(db: Pick<DrizzleDb, 'execute'>, companyId: string, now: Date = new Date()): Promise<OutboxFigures> {
  const res = await db.execute<{ pending: string; dead: string; oldest: string | null }>(sql`
    SELECT count(*) FILTER (WHERE status = 'pending') AS pending,
           count(*) FILTER (WHERE status = 'dead') AS dead,
           extract(epoch FROM (${now.toISOString()}::timestamptz - min(created_at) FILTER (WHERE status = 'pending'))) AS oldest
    FROM kernel_outbox WHERE company_id = ${companyId} AND status IN ('pending', 'dead')`);
  const r = [...res][0];
  return { pending: Number(r?.pending ?? 0), dead: Number(r?.dead ?? 0), oldestPendingSeconds: r?.oldest === null || r?.oldest === undefined ? null : Math.max(0, Math.round(Number(r.oldest))) };
}

export interface DeadEvent {
  id: number;
  eventType: string;
  subjectType: string;
  subjectId: string;
  attempts: number;
  lastError: string | null;
  createdAt: Date;
}

/** Events that gave up, newest first, a page at a time (`after` is the id of the last one seen). */
export async function deadEvents(db: Pick<DrizzleDb, 'select'>, companyId: string, after: number | null = null, take = 30): Promise<{ rows: DeadEvent[]; next: number | null }> {
  const rows = await db
    .select({ id: kernelOutbox.id, eventType: kernelOutbox.eventType, subjectType: kernelOutbox.subjectType, subjectId: kernelOutbox.subjectId, attempts: kernelOutbox.attempts, lastError: kernelOutbox.lastError, createdAt: kernelOutbox.createdAt })
    .from(kernelOutbox)
    .where(and(eq(kernelOutbox.companyId, companyId), eq(kernelOutbox.status, 'dead'), after === null ? undefined : sql`${kernelOutbox.id} < ${after}`))
    .orderBy(desc(kernelOutbox.id))
    .limit(take + 1);
  const page = rows.slice(0, take);
  return { rows: page, next: rows.length > take ? (page[page.length - 1]?.id ?? null) : null };
}

/** Puts a dead event back in line for another go. Only this company's own dead events. */
export async function retryDeadEvent(db: Pick<DrizzleDb, 'update'>, companyId: string, id: number, now: Date = new Date()): Promise<boolean> {
  const rows = await db
    .update(kernelOutbox)
    .set({ status: 'pending', attempts: 0, nextAttemptAt: now, lastError: null })
    .where(and(eq(kernelOutbox.id, id), eq(kernelOutbox.companyId, companyId), eq(kernelOutbox.status, 'dead')))
    .returning({ id: kernelOutbox.id });
  return rows.length > 0;
}
