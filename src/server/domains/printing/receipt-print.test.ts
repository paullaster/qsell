import { describe, expect, it } from 'vitest';
import type { PaperChoice } from '@/lib/print-profiles';
import type { ReceiptDocument } from '@/server/domains/finance/receivables/receipt-document';
import { receiptSlip, renderReceiptPrintout } from './receipt-print';

const receipt: ReceiptDocument = {
  company: {
    legalName: 'Acme Ltd', tradingName: 'Acme', email: 'a@acme.test', phone: '0700', streetAddress: '1 Road', city: 'Nairobi',
    countyOrState: 'Nairobi', postalCode: '00100', country: 'Kenya', kraPin: 'P000', primaryColor: '#111827', accentColor: '#4F46E5',
  },
  number: 'PAY-0001', status: 'posted', currency: 'KES', amount: '1500.00', rate: null, paymentDate: '2026-10-20', postingDate: '2026-10-20',
  customer: { name: 'Alice Cash', number: 'C0001' }, method: 'Cash', reference: null, payer: null, narration: null, cheque: null,
  items: [{ description: 'Sugar 2 kg', quantity: '3', unit: 'PCS', unitPrice: '500.00', amount: '1500.00' }], moreItems: 0, itemsTotal: '1500.00', applied: '1500.00',
  unapplied: '0.00', isDeposit: false, receivedBy: 'Wanjiru', reversedOn: null,
};

const text = (buffer: Buffer): string => buffer.toString('latin1');
const pages = (buffer: Buffer): number => (text(buffer).match(/\/Type \/Page\b(?!s)/g) ?? []).length;
const mediaBox = (buffer: Buffer): number[] => {
  const found = /\/MediaBox \[([^\]]+)\]/.exec(text(buffer));
  return (found?.[1] ?? '').trim().split(/\s+/).map(Number);
};
const mm = (points: number): number => Math.round((points * 25.4) / 72);

const roll80: PaperChoice = { preset: 'roll80', widthMm: 80, heightMm: null };
const a4: PaperChoice = { preset: 'a4', widthMm: 210, heightMm: 297 };

describe('receipt printout', () => {
  it('reads the receipt as one column for a roll', () => {
    const slip = receiptSlip(receipt, '2026-10-20');
    expect(slip.heading[0]).toBe('Acme');
    expect(slip.facts).toContainEqual(['Receipt', 'PAY-0001']);
    expect(slip.totals.at(-1)).toEqual(['Amount received', 'KES 1,500.00', true]);
  });

  it('cuts a roll to its width, with one page for each copy', async () => {
    const pdf = await renderReceiptPrintout(receipt, '2026-10-20', { paper: roll80, marks: ['ORIGINAL', 'COPY 2', 'COPY 3'] });
    expect(pages(pdf)).toBe(3);
    const [width, , , height] = [mediaBox(pdf)[2] ?? 0, 0, 0, mediaBox(pdf)[3] ?? 0];
    expect(mm(width)).toBe(80);
    expect(height).toBeLessThan(800);
  });

  it('is as wide as a 58 mm roll when asked', async () => {
    const pdf = await renderReceiptPrintout(receipt, '2026-10-20', { paper: { preset: 'roll58', widthMm: 58, heightMm: null }, marks: ['ORIGINAL'] });
    expect(mm(mediaBox(pdf)[2] ?? 0)).toBe(58);
  });

  it('keeps the full page design on A4 and prints each copy on its own page', async () => {
    const pdf = await renderReceiptPrintout(receipt, '2026-10-20', { paper: a4, marks: ['ORIGINAL', 'COPY 2'] });
    expect(pages(pdf)).toBe(2);
    expect(mm(mediaBox(pdf)[2] ?? 0)).toBe(210);
  });

  it('draws the same design on other wide paper', async () => {
    const pdf = await renderReceiptPrintout(receipt, '2026-10-20', { paper: { preset: 'custom', widthMm: 148, heightMm: 210 }, marks: ['ORIGINAL'] });
    expect(mm(mediaBox(pdf)[2] ?? 0)).toBe(148);
    expect(mm(mediaBox(pdf)[3] ?? 0)).toBe(210);
  });
});
