import { usable } from '@/lib/values';
import type { CompanyProfile } from '@/server/ports/communications';

/** What the printed stock transfer note holds. A detail that was not written is not here, so it is not drawn. Pure. */
export interface TransferNoteDocument {
  company: CompanyProfile;
  number: string;
  /** Plain words for where the transfer stands: "Draft", "Sent", "Received"... */
  status: string;
  from: { code: string; name: string };
  to: { code: string; name: string };
  note: string | null;
  cancelReason: string | null;
  createdOn: string;
  sentOn: string | null;
  receivedOn: string | null;
  preparedBy: string | null;
  sentBy: string | null;
  /** Who recorded the last receipt, from the transfer's history. */
  receivedBy: string | null;
  lines: { sku: string; name: string; unit: string; quantity: string; /** How it was written when that was a case or pack, like "2 case". */ entered: string | null; sent: string | null; received: string | null; difference: string | null }[];
  printedOn: string;
}

export interface TransferNoteInput {
  number: string;
  state: string;
  from: { code: string; name: string };
  to: { code: string; name: string };
  note: string;
  cancelReason: string | null;
  createdAt: string;
  shippedAt: string | null;
  lastReceivedAt: string | null;
  preparedBy: string | null;
  sentBy: string | null;
  receivedBy: string | null;
  lines: { sku: string; name: string; unit: string; entered?: string | null; quantity: number; shipped: number; received: number; writtenOff: number; returned: number }[];
}

export const TRANSFER_NOTE_STATUS: Record<string, string> = {
  draft: 'Draft',
  requested: 'Waiting for approval',
  approved: 'Approved',
  shipped: 'On its way',
  partly_received: 'Partly received',
  received: 'Received',
  closed: 'Closed',
  cancelled: 'Cancelled',
};

const qty = (n: number): string => String(Math.round(n * 1000) / 1000 + 0);
const day = (iso: string | null): string | null => (iso === null ? null : iso.slice(0, 10));

/**
 * The printable form of a transfer. No prices: it travels with the stock. The sent and received columns appear only once the stock
 * has left, and the difference only where something did not arrive in full.
 */
export function buildTransferNote(i: TransferNoteInput, company: CompanyProfile, printedOn: string): TransferNoteDocument {
  const left = i.shippedAt !== null;
  return {
    company,
    number: i.number,
    status: TRANSFER_NOTE_STATUS[i.state] ?? i.state,
    from: i.from,
    to: i.to,
    note: usable(i.note) ? i.note.trim() : null,
    cancelReason: usable(i.cancelReason) ? i.cancelReason : null,
    createdOn: i.createdAt.slice(0, 10),
    sentOn: day(i.shippedAt),
    receivedOn: day(i.lastReceivedAt),
    preparedBy: usable(i.preparedBy) ? i.preparedBy : null,
    sentBy: usable(i.sentBy) ? i.sentBy : null,
    receivedBy: usable(i.receivedBy) ? i.receivedBy : null,
    lines: i.lines.map((l) => {
      const missing = l.shipped - l.received - l.writtenOff - l.returned;
      const short = left && (l.writtenOff > 0 || l.returned > 0 || (l.received > 0 && missing > 0));
      return {
        sku: l.sku,
        name: l.name,
        unit: l.unit,
        quantity: qty(l.quantity),
        entered: usable(l.entered) ? l.entered : null,
        sent: left ? qty(l.shipped) : null,
        received: l.received > 0 ? qty(l.received) : null,
        difference: short ? qty(l.shipped - l.received) : null,
      };
    }),
    printedOn,
  };
}

export const transferNoteFileName = (number: string): string => `stock-transfer-${number.replace(/[^A-Za-z0-9-]/g, '_')}.pdf`;
