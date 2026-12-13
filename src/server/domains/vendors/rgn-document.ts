import { labelled, usable } from '@/lib/values';
import type { CompanyProfile } from '@/server/ports/communications';

/** What the printed goods received note holds. A detail that was not written is not here, so it is not drawn. Pure. */
export interface GoodsReceivedNoteDocument {
  number: string;
  receivedDate: string;
  deliveryNoteNo: string;
  orderNumber: string | null;
  vendorName: string;
  vehicle: string | null;
  place: string | null;
  notes: string | null;
  company: CompanyProfile;
  lines: { description: string; unit: string; delivered: string; accepted: string; rejected: string | null; reason: string | null; held: string | null; batch: string | null }[];
  charges: { kind: string; reference: string; amount: string }[];
}

export interface GoodsReceivedNoteInput {
  number: string;
  receivedDate: string;
  deliveryNoteNo: string;
  orderNumber: string | null;
  vendorName: string;
  vehicle: string | null;
  place: string | null;
  notes: string | null;
  lines: { description: string; unit: string; delivered: string; accepted: string; rejected: string; rejectReason: string | null; held: string; lotCode: string | null; lotExpiresOn: string | null }[];
  charges: { kind: string; reference: string; amount: string }[];
}

const batchWords = (code: string | null, expires: string | null): string | null => {
  const text = [labelled('Batch ', code), labelled('expires ', expires)].filter((x): x is string => x !== null).join(', ');
  return text === '' ? null : text;
};
const qty = (v: string): string => String(Math.round(Number(v) * 1000) / 1000);
const some = (v: string): string | null => (Number(v) > 0 ? qty(v) : null);

export function buildGoodsReceivedNote(i: GoodsReceivedNoteInput, company: CompanyProfile, reasonName: (code: string) => string | null): GoodsReceivedNoteDocument {
  return {
    number: i.number,
    receivedDate: i.receivedDate,
    deliveryNoteNo: i.deliveryNoteNo,
    orderNumber: usable(i.orderNumber) ? i.orderNumber : null,
    vendorName: i.vendorName,
    vehicle: usable(i.vehicle) ? i.vehicle : null,
    place: usable(i.place) ? i.place : null,
    notes: usable(i.notes) ? i.notes : null,
    company,
    lines: i.lines.map((l) => ({
      description: l.description,
      unit: l.unit,
      delivered: qty(l.delivered),
      accepted: qty(l.accepted),
      rejected: some(l.rejected),
      reason: l.rejectReason === null ? null : reasonName(l.rejectReason),
      held: some(l.held),
      batch: batchWords(l.lotCode, l.lotExpiresOn),
    })),
    charges: i.charges,
  };
}

export const goodsReceivedNoteFileName = (number: string): string => `goods-received-note-${number.replace(/[^A-Za-z0-9-]/g, '')}.pdf`;
