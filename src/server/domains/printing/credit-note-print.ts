import { labelled, orElse, usable } from '@/lib/values';
import { resolveLocalLogoPath } from '@/server/adapters/pdf/pdfkit-invoice.adapter';
import type { SlipModel } from '@/server/adapters/pdf/pdfkit-slip.adapter';
import { CREDIT_NOTE_REASON_LABEL } from '@/lib/credit-note-form';
import type { CompanyProfile } from '@/server/ports/communications';
import type { CreditNoteLineRow, CreditNoteRow } from '@/server/db/drizzle/schema';

const figure = (n: number): string => n.toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const trimmed = (value: number | string): string => String(Math.round(Number(value) * 1000) / 1000);

/** What a credit note says. A detail that was not recorded is left out, never replaced by words. */
export function creditNoteModel(input: { note: CreditNoteRow; lines: CreditNoteLineRow[]; customer: string; phone: string }, company: CompanyProfile): SlipModel {
  const { note, lines } = input;
  const reason = Object.hasOwn(CREDIT_NOTE_REASON_LABEL, note.reasonCode) ? CREDIT_NOTE_REASON_LABEL[note.reasonCode] : '';
  return {
    heading: [
      orElse(company.tradingName, company.legalName),
      [company.streetAddress, company.city].filter(usable).join(', '),
      labelled('Tel ', orElse(company.tel, company.phone)) ?? '',
      labelled('PIN ', company.kraPin) ?? '',
    ].filter(usable),
    title: 'Credit note',
    facts: [
      ['Credit note', note.creditNoteNo],
      ['Date', note.createdAt.toISOString().slice(0, 10)],
      ['Against', note.sourceRef],
      ['Customer', input.customer],
      ['Phone', input.phone],
      ['Reason', reason],
    ],
    items: lines.map((l) => ({ description: l.description, quantity: trimmed(l.quantity), unit: l.unitCode ?? '', price: figure(Number(l.unitPrice)), amount: figure(Number(l.amount)) })),
    totals: [['Total credited', `${note.currency} ${figure(Number(note.totalAmount))}`, true]],
    notes: [note.reasonNote ?? ''].filter(usable),
    footer: '',
    look: { primary: usable(company.primaryColor) ? company.primaryColor : '#111827', accent: usable(company.accentColor) ? company.accentColor : '#4F46E5', logoPath: resolveLocalLogoPath(company.logoUrl) },
  };
}
