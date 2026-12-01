import { beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { drizzleDb } from '@/server/db/drizzle/client';
import type * as schemaModule from '@/server/db/drizzle/schema';
import { DEFAULT_PRINT_PROFILES, type PrintProfile } from '@/lib/print-profiles';
import type * as printLog from './print-log';
import type { PrintRequest } from './print-log';

/**
 * Printouts of a document (database): the first is the original, each later one is numbered, two people at the same moment never
 * both get the original, the reprint rule is enforced here, and a record of a printout cannot be changed.
 *   TEST_DATABASE_URL=postgres://... pnpm test
 */
const url = process.env.TEST_DATABASE_URL;
if (url !== undefined && url !== '') process.env.DATABASE_URL = url;

describe.skipIf(url === undefined || url === '')('printouts (database)', () => {
  let db: typeof drizzleDb;
  let schema: typeof schemaModule;
  let takePrintouts: typeof printLog.takePrintouts;
  let PrintRefused: typeof printLog.PrintRefused;
  let companyId: string;

  const profile = (patch: Partial<PrintProfile> = {}): PrintProfile => ({ ...DEFAULT_PRINT_PROFILES.invoice, ...patch });
  const request = (documentId: string, patch: Partial<PrintRequest> = {}): PrintRequest => ({
    companyId,
    kind: 'invoice',
    documentId,
    documentNumber: `INV-${documentId.slice(0, 4)}`,
    profile: profile(),
    count: null,
    channel: 'print',
    userId: 'cashier',
    canReprint: false,
    ...patch,
  });

  beforeAll(async () => {
    ({ drizzleDb: db } = await import('@/server/db/drizzle/client'));
    schema = await import('@/server/db/drizzle/schema');
    ({ takePrintouts, PrintRefused } = await import('./print-log'));
    const { getContainer } = await import('@/server/di/container');
    companyId = (await getContainer().companySettings.ensureSeeded()).id;
  });

  it('makes the first printout the original and numbers the next ones', async () => {
    const id = randomUUID();
    expect((await takePrintouts(db, request(id))).copyNos).toEqual([1]);
    expect((await takePrintouts(db, request(id, { profile: profile({ reprint: 'anyone' }) }))).copyNos).toEqual([2]);
    expect((await takePrintouts(db, request(id, { profile: profile({ reprint: 'anyone' }), count: 2 }))).copyNos).toEqual([3, 4]);
  });

  it('prints the automatic number of copies the first time, original first', async () => {
    const result = await takePrintouts(db, request(randomUUID(), { profile: profile({ copies: 3 }) }));
    expect(result.copyNos).toEqual([1, 2, 3]);
    const rows = await db.select().from(schema.documentPrintEvents).where(eq(schema.documentPrintEvents.batchId, result.batchId));
    expect(rows).toHaveLength(3);
    expect(new Set(rows.map((r) => r.printedBy))).toEqual(new Set(['cashier']));
  });

  it('refuses a reprint to someone without permission when the rule asks for it, and lets a permitted person through', async () => {
    const id = randomUUID();
    await takePrintouts(db, request(id));
    await expect(takePrintouts(db, request(id, { profile: profile({ reprint: 'permission' }) }))).rejects.toBeInstanceOf(PrintRefused);
    expect((await takePrintouts(db, request(id, { profile: profile({ reprint: 'permission' }), canReprint: true }))).copyNos).toEqual([2]);
  });

  it('refuses every reprint when the rule is never, whoever asks', async () => {
    const id = randomUUID();
    await takePrintouts(db, request(id, { profile: profile({ reprint: 'never' }) }));
    await expect(takePrintouts(db, request(id, { profile: profile({ reprint: 'never' }), canReprint: true }))).rejects.toThrow(/only one printout/);
  });

  it('refuses more copies than the document allows at once, and writes nothing', async () => {
    const id = randomUUID();
    await expect(takePrintouts(db, request(id, { profile: profile({ maxCopiesAtOnce: 2 }), count: 3 }))).rejects.toThrow(/At most 2/);
    expect((await takePrintouts(db, request(id))).copyNos).toEqual([1]);
  });

  it('gives only one of two simultaneous printers the original', async () => {
    const id = randomUUID();
    const open = profile({ reprint: 'anyone' });
    const results = await Promise.all(Array.from({ length: 6 }, () => takePrintouts(db, request(id, { profile: open }))));
    const numbers = results.flatMap((r) => r.copyNos).sort((a, b) => a - b);
    expect(numbers).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('keeps documents apart: another document starts again at the original', async () => {
    const a = randomUUID();
    const b = randomUUID();
    await takePrintouts(db, request(a));
    expect((await takePrintouts(db, request(b))).copyNos).toEqual([1]);
  });

  it('counts a part invoice apart from the order invoice that shares its order', async () => {
    const order = randomUUID();
    const open = profile({ reprint: 'anyone' });
    await takePrintouts(db, request(order));
    expect((await takePrintouts(db, request(`part:${order}`, { documentNumber: 'INV-1-1' }))).copyNos).toEqual([1]);
    expect((await takePrintouts(db, request(`part:${order}`, { documentNumber: 'INV-1-1', profile: open }))).copyNos).toEqual([2]);
    expect((await takePrintouts(db, request(order, { profile: open }))).copyNos).toEqual([2]);
  });

  it('counts a download as a printout too', async () => {
    const id = randomUUID();
    await takePrintouts(db, request(id, { channel: 'download' }));
    await expect(takePrintouts(db, request(id, { channel: 'print' }))).rejects.toBeInstanceOf(PrintRefused);
  });

  it('cannot change or remove a record of a printout', async () => {
    const id = randomUUID();
    await takePrintouts(db, request(id));
    await expect(db.update(schema.documentPrintEvents).set({ copyNo: 9 }).where(eq(schema.documentPrintEvents.documentId, id))).rejects.toThrow();
    await expect(db.delete(schema.documentPrintEvents).where(eq(schema.documentPrintEvents.documentId, id))).rejects.toThrow();
  });

  it('lists the printouts newest first with who made them, counts originals and copies, and narrows by document, number and day', async () => {
    const { PrintHistory } = await import('./print-history');
    const history = new PrintHistory(db);
    const [user] = await db.insert(schema.users).values({ email: `printer-${randomUUID().slice(0, 8)}@example.test`, passwordHash: 'x', name: 'Wanjiku Printer', role: 'admin' }).returning({ id: schema.users.id });
    const who = user?.id ?? '';
    const number = `HIST-${randomUUID().slice(0, 6).toUpperCase()}`;
    const id = randomUUID();
    const again = profile({ reprint: 'anyone' });
    await takePrintouts(db, request(id, { documentNumber: number, userId: who }));
    await takePrintouts(db, request(id, { documentNumber: number, userId: 'cashier', profile: again }));
    await takePrintouts(db, request(randomUUID(), { documentNumber: `${number}-B`, kind: 'credit_note', userId: who }));

    const all = await history.page(companyId, { query: number });
    expect(all.rows.map((r) => [r.documentNumber, r.copyNo])).toEqual([[`${number}-B`, 1], [number, 2], [number, 1]]);
    expect(all.rows[0]?.printedBy).toBe('Wanjiku Printer');
    expect(all.rows[1]?.printedBy).toBe('cashier');
    expect(await history.totals(companyId, { query: number })).toEqual({ printouts: 3, originals: 2, copies: 1, reprinted: 1 });

    const notes = await history.page(companyId, { query: number, kind: 'credit_note' });
    expect(notes.rows.map((r) => r.documentNumber)).toEqual([`${number}-B`]);
    expect((await history.page(companyId, { query: 'Wanjiku Printer', kind: 'credit_note' })).rows.some((r) => r.documentNumber === `${number}-B`)).toBe(true);
    expect((await history.page(companyId, { query: number, from: '2000-01-01', to: '2000-01-31' })).rows).toEqual([]);

    const first = await history.page(companyId, { query: number, cursor: null });
    const second = await history.page(companyId, { query: number, cursor: first.rows[1]?.id ?? '' });
    expect(second.rows.map((r) => r.copyNo)).toEqual([1]);
  });
});
