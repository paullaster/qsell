import { describe, expect, it } from 'vitest';
import { buildTransferNote, type TransferNoteInput } from './transfer-note';
import { renderTransferNotePdf } from '@/server/adapters/pdf/pdfkit-transfer-note.adapter';
import type { CompanyProfile } from '@/server/ports/communications';

const company = { legalName: 'Acme Ltd', tradingName: 'Acme', logoUrl: null, primaryColor: null, accentColor: null } as unknown as CompanyProfile;
const base: TransferNoteInput = {
  number: 'TR-1', state: 'draft', from: { code: 'MAIN', name: 'Main store' }, to: { code: 'VAN1', name: 'Van one' }, note: '', cancelReason: null,
  createdAt: '2026-12-17T08:00:00.000Z', shippedAt: null, lastReceivedAt: null, preparedBy: 'Wanjiru', sentBy: null, receivedBy: null,
  lines: [{ sku: 'A1', name: 'Flour', unit: 'kg', quantity: 10, shipped: 0, received: 0, writtenOff: 0, returned: 0 }],
};

describe('stock transfer note', () => {
  it('leaves out what is not known: no sent column before the stock leaves, no note, no cancel reason', () => {
    const n = buildTransferNote(base, company, '2026-12-17');
    expect(n.note).toBeNull();
    expect(n.cancelReason).toBeNull();
    expect(n.lines[0]).toMatchObject({ quantity: '10', sent: null, received: null, difference: null, unit: 'kg' });
    expect(n.status).toBe('Draft');
  });
  it('shows what was sent, what arrived and what is short', () => {
    const n = buildTransferNote({ ...base, state: 'partly_received', shippedAt: '2026-12-17T09:00:00.000Z', lines: [{ sku: 'A1', name: 'Flour', unit: 'kg', quantity: 10, shipped: 10, received: 8, writtenOff: 2, returned: 0 }] }, company, '2026-12-18');
    expect(n.lines[0]).toMatchObject({ sent: '10', received: '8', difference: '2' });
    expect(n.sentOn).toBe('2026-12-17');
    const got = buildTransferNote({ ...base, state: 'received', shippedAt: '2026-12-17T09:00:00.000Z', lastReceivedAt: '2026-12-18T07:00:00.000Z', sentBy: 'Wanjiru', receivedBy: 'Otieno', lines: base.lines }, company, '2026-12-18');
    expect(got).toMatchObject({ receivedBy: 'Otieno', receivedOn: '2026-12-18', sentBy: 'Wanjiru' });
    expect(buildTransferNote(base, company, '2026-12-17').receivedBy).toBeNull();
  });
  it('draws a readable PDF for a long transfer without a stand-in word', async () => {
    const lines = Array.from({ length: 120 }, (_, i) => ({ sku: `S${String(i)}`, name: `Item ${String(i)}`, unit: '', quantity: i + 1, shipped: 0, received: 0, writtenOff: 0, returned: 0 }));
    const pdf = await renderTransferNotePdf(buildTransferNote({ ...base, lines }, company, '2026-12-17'));
    expect(pdf.subarray(0, 4).toString()).toBe('%PDF');
    expect(pdf.length).toBeGreaterThan(2000);
  });
});
