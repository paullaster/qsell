import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import type { drizzleDb } from '@/server/db/drizzle/client';
import { documentPrintEvents } from '@/server/db/drizzle/schema';
import {
  mayPrint,
  nextCopyNumbers,
  paperSize,
  PAPER_PRESET_LABELS,
  type PrintDocument,
  type PrintProfile,
} from '@/lib/print-profiles';

type Db = typeof drizzleDb;

export type PrintChannel = 'print' | 'download' | 'email';

export class PrintRefused extends Error {}

export interface PrintRequest {
  companyId: string;
  kind: PrintDocument;
  documentId: string;
  documentNumber: string;
  profile: PrintProfile;
  /** How many printouts this request takes. Left out: the profile's copies for the first printing, one for any later one. */
  count: number | null;
  channel: PrintChannel;
  userId: string;
  canReprint: boolean;
}

export interface Printouts {
  batchId: string;
  copyNos: number[];
}

const paperLabel = (profile: PrintProfile): string => {
  const { widthMm, heightMm } = paperSize(profile.paper);
  return profile.paper.preset === 'custom'
    ? `${String(widthMm)} × ${heightMm === null ? 'roll' : String(heightMm)} mm`
    : PAPER_PRESET_LABELS[profile.paper.preset];
};

/**
 * Takes the next printouts of a document and writes them down, in one transaction. The numbers come from a count made under a lock
 * that belongs to this one document, so two people printing at the same moment get different numbers and only one of them is the
 * original. The rule for printing again is applied here, on the server, with the permission the server found for this person.
 */
export async function takePrintouts(db: Db, request: PrintRequest): Promise<Printouts> {
  if (request.count !== null && (!Number.isInteger(request.count) || request.count < 1)) throw new PrintRefused('Choose how many copies to print.');
  return await db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`print:${request.companyId}:${request.kind}:${request.documentId}`}, 0))`,
    );
    const [row] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(documentPrintEvents)
      .where(
        and(
          eq(documentPrintEvents.companyId, request.companyId),
          eq(documentPrintEvents.documentKind, request.kind),
          eq(documentPrintEvents.documentId, request.documentId),
        ),
      );
    const printedBefore = row?.n ?? 0;
    const decision = mayPrint(request.profile.reprint, printedBefore, request.canReprint);
    if (!decision.ok) throw new PrintRefused(decision.reason);
    const count = request.count ?? (printedBefore === 0 ? request.profile.copies : 1);
    if (count > request.profile.maxCopiesAtOnce) {
      throw new PrintRefused(`At most ${String(request.profile.maxCopiesAtOnce)} copies can be printed at a time.`);
    }
    const copyNos = nextCopyNumbers(printedBefore, count);
    const batchId = randomUUID();
    await tx.insert(documentPrintEvents).values(
      copyNos.map((copyNo) => ({
        companyId: request.companyId,
        documentKind: request.kind,
        documentId: request.documentId,
        documentNumber: request.documentNumber,
        copyNo,
        batchId,
        channel: request.channel,
        printerType: request.profile.printerType,
        printerName: request.profile.printerName,
        paperLabel: paperLabel(request.profile),
        printedBy: request.userId,
      })),
    );
    return { batchId, copyNos };
  });
}

/** How many times a document has been printed, for showing "Printed 2 times" beside its print button. */
export async function printedCount(
  db: Db,
  companyId: string,
  kind: PrintDocument,
  documentId: string,
): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(documentPrintEvents)
    .where(
      and(
        eq(documentPrintEvents.companyId, companyId),
        eq(documentPrintEvents.documentKind, kind),
        eq(documentPrintEvents.documentId, documentId),
      ),
    );
  return row?.n ?? 0;
}
