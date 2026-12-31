import type { DrizzleDb } from '@/server/db/drizzle/client';

/** One line of a document, as an approver reads it: the unit is its own column and the amount is worked out by the database. */
export interface ApprovalLine {
  id: string;
  no: number;
  description: string;
  quantity: string;
  unit: string;
  unitPrice: string;
  amount: string;
}

export interface ApprovalLinesPage {
  /** Over every line of the document, counted and added by the database. */
  count: number;
  total: string;
  currency: string;
  rows: ApprovalLine[];
  nextCursor: string | null;
}

/**
 * How a kind of document shows its lines to the person asked to approve it: largest value first, a page at a time, however many lines there
 * are. A module that has lines registers one; the approval screen never reads a document's lines any other way.
 */
export interface ApprovalLineProvider {
  read(db: DrizzleDb, companyId: string, documentId: string, cursor: string | null, size: number): Promise<ApprovalLinesPage | null>;
}
