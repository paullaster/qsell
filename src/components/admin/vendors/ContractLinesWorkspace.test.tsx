// @vitest-environment jsdom
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { required } from '@/lib/values';
import { ContractLinesWorkspace, type ContractLine } from './ContractLinesWorkspace';

const page = vi.fn();
const save = vi.fn();
const change = vi.fn();
const remove = vi.fn();
vi.mock('@/components/ui/useMediaQuery', () => ({ useMediaQuery: () => true }));
vi.mock('@/components/ui/useDebouncedValue', () => ({ useDebouncedValue: (v: string) => v }));
vi.mock('@/components/ui/autocomplete/ChoicePicker', () => ({ ChoicePicker: ({ label }: { label: string }) => <input aria-label={label} readOnly /> }));
vi.mock('@/server/domains/vendors/contract-actions', () => ({
  contractLinesAction: (...a: unknown[]) => page(...a) as unknown,
  saveContractLinesAction: (...a: unknown[]) => save(...a) as unknown,
  changeContractLinesAction: (...a: unknown[]) => change(...a) as unknown,
  removeContractLinesAction: (...a: unknown[]) => remove(...a) as unknown,
  addContractItemsAction: vi.fn(),
  importContractRowsAction: vi.fn(),
}));

const line = (over: Partial<ContractLine> = {}): ContractLine => ({ id: 'l1', no: 1, productId: 'p1', description: 'Kienyeji Eggs', specification: '', unit: 'TRAY', unitPrice: '450.00', discountPercent: '0.00', taxRate: '16.00', maxQuantity: '', used: '0', left: '', ...over });
beforeEach(() => {
  page.mockResolvedValue({ ok: true, data: { rows: [line()], matching: 1, count: 1, total: '' } });
  save.mockResolvedValue({ ok: true, data: { ok: true } });
  change.mockResolvedValue({ ok: true, data: { changed: 1, skipped: 0 } });
  remove.mockResolvedValue({ ok: true, data: { removed: 1 } });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('the items of a vendor contract', () => {
  it('shows the unit, the agreed price, the discount, the tax and the limit each as a column of its own, with the company’s currency in the price head', async () => {
    const view = render(<ContractLinesWorkspace id="c1" editable currency="RWF" />);
    expect((await view.findAllByDisplayValue('Kienyeji Eggs')).length).toBeGreaterThan(0);
    for (const head of ['Item', 'Unit', 'Agreed price (RWF)', 'Discount %', 'Tax %', 'Most to order']) expect(view.getAllByText(head).length).toBeGreaterThan(0);
    expect(view.getAllByLabelText('Unit of line 1').length).toBeGreaterThan(0);
    expect(view.queryByText('Ordered')).toBeNull();
  });

  it('keeps a limit that is not set empty, never a made-up number', async () => {
    const view = render(<ContractLinesWorkspace id="c1" editable currency="RWF" />);
    await view.findAllByDisplayValue('Kienyeji Eggs');
    expect((required(view.getAllByLabelText('Most to order of line 1')[0]) as HTMLInputElement).value).toBe('');
  });

  it('saves a changed price a moment later, by line, with the other values as they were', async () => {
    const view = render(<ContractLinesWorkspace id="c1" editable currency="RWF" />);
    await view.findAllByDisplayValue('Kienyeji Eggs');
    fireEvent.change(required(view.getAllByLabelText('Agreed price of line 1')[0]), { target: { value: '480' } });
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1), { timeout: 3000 });
    expect(save).toHaveBeenCalledWith('c1', [expect.objectContaining({ id: 'l1', unitPrice: '480', unit: 'TRAY', taxRate: '16.00' })]);
  });

  it('names the line that could not be kept, in the row', async () => {
    save.mockResolvedValue({ ok: true, data: { ok: false, problems: [{ key: 'l1', message: 'The agreed price is an amount, like 250 or 99.50.' }] } });
    const view = render(<ContractLinesWorkspace id="c1" editable currency="RWF" />);
    await view.findAllByDisplayValue('Kienyeji Eggs');
    fireEvent.change(required(view.getAllByLabelText('Agreed price of line 1')[0]), { target: { value: 'free' } });
    expect((await view.findAllByText('The agreed price is an amount, like 250 or 99.50.')).length).toBeGreaterThan(0);
  });

  it('shows what has been ordered and what is left, and cannot be edited, once the contract is in force', async () => {
    page.mockResolvedValue({ ok: true, data: { rows: [line({ maxQuantity: '100.000', used: '60', left: '40' })], matching: 1, count: 1, total: '' } });
    const view = render(<ContractLinesWorkspace id="c1" editable={false} currency="RWF" />);
    await view.findAllByText('60');
    expect(view.getAllByText('Ordered').length).toBeGreaterThan(0);
    expect(view.getAllByText('Left').length).toBeGreaterThan(0);
    expect((required(view.getAllByLabelText('Agreed price of line 1')[0]) as HTMLInputElement).disabled).toBe(true);
    expect(view.queryByLabelText('Add a stock item')).toBeNull();
  });

  it('raises every price by a percentage in one step on all the lines', async () => {
    const view = render(<ContractLinesWorkspace id="c1" editable currency="RWF" />);
    await view.findAllByDisplayValue('Kienyeji Eggs');
    fireEvent.click(required(view.getAllByLabelText('Choose line 1')[0]));
    fireEvent.change(view.getByLabelText('Raise or lower the price by %'), { target: { value: '5' } });
    fireEvent.click(required(view.getAllByRole('button', { name: 'Set' })[1]));
    await waitFor(() => expect(change).toHaveBeenCalledWith('c1', { ids: ['l1'] }, { priceChangePercent: '5' }));
  });
});
