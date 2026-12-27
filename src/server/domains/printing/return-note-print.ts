import { labelled, orElse, usable } from '@/lib/values';
import { resolveLocalLogoPath } from '@/server/adapters/pdf/pdfkit-invoice.adapter';
import type { SlipModel } from '@/server/adapters/pdf/pdfkit-slip.adapter';
import { CREDIT_NOTE_REASON_LABEL } from '@/lib/credit-note-form';
import type { CompanyProfile } from '@/server/ports/communications';
import type { ReturnReceiptLineRow, ReturnReceiptRow } from '@/server/db/drizzle/schema';

const count = (value: number | string): string => String(Math.round(Number(value) * 1000) / 1000);

/** The record of goods coming back: what was expected and what has been counted in so far. Nothing is shown for what is not known. */
export function returnNoteModel(input: { r: ReturnReceiptRow; lines: ReturnReceiptLineRow[]; creditNoteNo: string | null; sourceRef: string; reasonCode: string }, company: CompanyProfile): SlipModel {
  const { r, lines } = input;
  const counted = r.status !== 'awaiting_goods';
  return {
    heading: [
      orElse(company.tradingName, company.legalName),
      [company.streetAddress, company.city].filter(usable).join(', '),
      labelled('Tel ', orElse(company.tel, company.phone)) ?? '',
      labelled('PIN ', company.kraPin) ?? '',
    ].filter(usable),
    title: 'Return note',
    facts: [
      ['Return', r.number],
      ['Date', r.createdAt.toISOString().slice(0, 10)],
      ['Order', input.sourceRef],
      // A return still waiting for its goods has no credit note yet: the line is left out, not written as a stand-in.
      ...(input.creditNoteNo === null ? [] : ([['Credit note', input.creditNoteNo]] as [string, string][])),
      ['Reason', Object.hasOwn(CREDIT_NOTE_REASON_LABEL, input.reasonCode) ? CREDIT_NOTE_REASON_LABEL[input.reasonCode] : ''],
    ],
    items: lines.map((l) => ({ description: l.description, quantity: count(l.expectedQty), unit: l.unitCode ?? '', amount: counted ? count(l.receivedQty) : '' })),
    totals: [],
    notes: [],
    footer: '',
    columns: { detail: 'Expected', amount: 'Received' },
    look: { primary: usable(company.primaryColor) ? company.primaryColor : '#111827', accent: usable(company.accentColor) ? company.accentColor : '#4F46E5', logoPath: resolveLocalLogoPath(company.logoUrl) },
  };
}
