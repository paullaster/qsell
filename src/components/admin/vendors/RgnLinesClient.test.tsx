// @vitest-environment jsdom
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { required } from '@/lib/values';
import { RgnLinesClient, type LinesContext, type RgnLine } from './RgnLinesClient';

const page = vi.fn();
const save = vi.fn();
const change = vi.fn();
vi.mock('@/components/ui/useMediaQuery', () => ({ useMediaQuery: () => true }));
vi.mock('@/components/ui/useDebouncedValue', () => ({ useDebouncedValue: (v: string) => v }));
vi.mock('@/components/ui/autocomplete/ChoicePicker', () => ({ ChoicePicker: ({ label }: { label: string }) => <input aria-label={label} readOnly /> }));
vi.mock('@/components/admin/item-card/ScanBox', () => ({ ScanBox: ({ label }: { label: string }) => <input aria-label={label} readOnly /> }));
vi.mock('@/server/domains/vendors/rgn-actions', () => ({
  rgnLinesAction: (...a: unknown[]) => page(...a) as unknown,
  saveRgnLinesAction: (...a: unknown[]) => save(...a) as unknown,
  changeRgnLinesAction: (...a: unknown[]) => change(...a) as unknown,
  importRgnRowsAction: vi.fn(),
  scanRgnAction: vi.fn(),
}));
beforeEach(() => {
  page.mockResolvedValue({ ok: true, data: { rows: [line()], matching: 1, count: 1, total: '0' } });
  save.mockResolvedValue({ ok: true, data: { problems: [], total: '1' } });
  change.mockResolvedValue({ ok: true, data: { changed: 1, skipped: 0, total: '1' } });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const line = (over: Partial<RgnLine> = {}): RgnLine => ({
  id: 'l1', no: 1, productId: 'p1', description: 'Solar panel 450W', sku: 'SP-450', unit: 'PCS', ordered: '10', received: '0', toCome: '10', tracking: 'none', shelfLifeDays: null, units: [], unitId: '', size: '1', perLine: '1',
  delivered: '', rejected: '', rejectReason: '', held: '', accepted: null, inBond: false, binId: '', binLabel: '', lotCode: '', madeOn: '', expiresOn: '', supplierLot: '', stamps: [], findings: [], ...over,
});
const ctx = (over: Partial<LinesContext> = {}): LinesContext => ({ noteId: 'n1', editable: true, blind: false, reasons: [{ code: 'damaged', name: 'Damaged' }], binsOn: false, placeId: '', canHold: false, bonded: false, refreshKey: 0, onCounted: vi.fn(), onFlush: () => undefined, ...over });

describe('the lines of a received goods note', () => {
  it('shows what was ordered beside the unit, and takes the count a line at a time', async () => {
    const view = render(<RgnLinesClient ctx={ctx()} />);
    expect((await view.findAllByText('Solar panel 450W')).length).toBeGreaterThan(0);
    expect(view.getAllByText('Still to come').length).toBeGreaterThan(0);
    expect(view.getAllByText('PCS').length).toBeGreaterThan(0);
    fireEvent.change(required(view.getAllByLabelText('Arrived: Solar panel 450W')[0]), { target: { value: '4' } });
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1), { timeout: 3000 });
    expect(save).toHaveBeenCalledWith('n1', [expect.objectContaining({ poLineId: 'l1', delivered: '4' })]);
  });

  it('does not show what was ordered when the count is blind, and offers no step that fills it in from the order', async () => {
    page.mockResolvedValue({ ok: true, data: { rows: [line({ ordered: '', received: '', toCome: '' })], matching: 1, count: 1, total: '0' } });
    const view = render(<RgnLinesClient ctx={ctx({ blind: true })} />);
    await view.findAllByText('Solar panel 450W');
    expect(view.queryByText('Still to come')).toBeNull();
    expect(view.queryByText('Ordered')).toBeNull();
    fireEvent.click(required(view.getAllByLabelText('Choose line 1')[0]));
    expect(view.queryByRole('button', { name: 'All of what is still to come arrived' })).toBeNull();
    expect(view.getByRole('button', { name: 'Clear the count' })).toBeTruthy();
  });

  it('counts everything still to come on the chosen lines in one step', async () => {
    const view = render(<RgnLinesClient ctx={ctx()} />);
    await view.findAllByText('Solar panel 450W');
    fireEvent.click(required(view.getAllByLabelText('Choose line 1')[0]));
    fireEvent.click(view.getByRole('button', { name: 'All of what is still to come arrived' }));
    await waitFor(() => expect(change).toHaveBeenCalledWith('n1', { ids: ['l1'] }, { mode: 'as_ordered' }));
    expect(await view.findByText('1 line changed.')).toBeTruthy();
  });

  it('names the line that could not be kept, in the row', async () => {
    save.mockResolvedValue({ ok: true, data: { problems: [{ key: 'l1', message: 'Say why the goods were refused.' }], total: '0' } });
    const view = render(<RgnLinesClient ctx={ctx()} />);
    await view.findAllByText('Solar panel 450W');
    fireEvent.change(required(view.getAllByLabelText('Arrived: Solar panel 450W')[0]), { target: { value: '5' } });
    expect((await view.findAllByText('Say why the goods were refused.', {}, { timeout: 3000 })).length).toBeGreaterThan(0);
  });

  it('keeps the unit, bin, batch and stamps out of the way until Details is opened', async () => {
    page.mockResolvedValue({ ok: true, data: { rows: [line({ tracking: 'lot_expiry', delivered: '4', accepted: '4' })], matching: 1, count: 1, total: '1' } });
    const view = render(<RgnLinesClient ctx={ctx()} />);
    await view.findAllByText('Solar panel 450W');
    expect(view.queryByLabelText('Batch number')).toBeNull();
    fireEvent.click(required(view.getAllByRole('button', { name: /Details of line 1/ })[0]));
    expect(await view.findByLabelText('Batch number')).toBeTruthy();
    expect(view.getByRole('button', { name: 'Add a range of stamps' })).toBeTruthy();
  });

  it('is only read once the note is posted', async () => {
    page.mockResolvedValue({ ok: true, data: { rows: [line({ delivered: '7', accepted: '7' })], matching: 1, count: 1, total: '1' } });
    const view = render(<RgnLinesClient ctx={ctx({ editable: false })} />);
    await view.findAllByText('Solar panel 450W');
    expect((required(view.getAllByLabelText('Arrived: Solar panel 450W')[0]) as HTMLInputElement).disabled).toBe(true);
    expect(view.queryByRole('button', { name: /Details of line/ })).toBeNull();
  });
});
