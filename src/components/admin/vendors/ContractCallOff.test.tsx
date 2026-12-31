// @vitest-environment jsdom
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { required } from '@/lib/values';
import type { ContractLine } from './ContractLinesWorkspace';
import { ContractCallOff } from './ContractCallOff';

const page = vi.fn();
const callOff = vi.fn();
const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
vi.mock('@/components/ui/useMediaQuery', () => ({ useMediaQuery: () => true }));
vi.mock('@/components/ui/useDebouncedValue', () => ({ useDebouncedValue: (v: string) => v }));
vi.mock('@/server/domains/vendors/contract-actions', () => ({
  contractLinesAction: (...a: unknown[]) => page(...a) as unknown,
  callOffAction: (...a: unknown[]) => callOff(...a) as unknown,
}));

const line = (id: string, description: string, over: Partial<ContractLine> = {}): ContractLine => ({ id, no: 1, productId: 'p', description, specification: '', unit: 'TRAY', unitPrice: '450.00', discountPercent: '0', taxRate: '0', maxQuantity: '', used: '0', left: '', ...over });
beforeEach(() => {
  page.mockImplementation((_id: string, q: { query: string }) =>
    Promise.resolve({ ok: true, data: { rows: q.query === 'rice' ? [line('r', 'Rice 25kg')] : [line('a', 'Kienyeji Eggs'), line('b', 'Milk 1L', { left: '40' })], matching: q.query === 'rice' ? 1 : 2, count: 2, total: '' } }),
  );
  callOff.mockResolvedValue({ ok: true, data: { id: 'po1' } });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('ordering from a contract in force', () => {
  it('lists the items a page at a time from the server, with the unit and price in columns of their own', async () => {
    const view = render(<ContractCallOff contractId="c1" currency="RWF" ceiling={null} />);
    expect((await view.findAllByText('Kienyeji Eggs')).length).toBeGreaterThan(0);
    expect(view.getAllByText('Unit').length).toBeGreaterThan(0);
    expect(view.getAllByText('Agreed price (RWF)').length).toBeGreaterThan(0);
    expect(page).toHaveBeenCalledWith('c1', { query: '', offset: 0, limit: 50 });
  });

  it('keeps what was asked for while the person searches for other items, and sends all of it', async () => {
    const view = render(<ContractCallOff contractId="c1" currency="RWF" ceiling="9000.00" />);
    await view.findAllByText('Kienyeji Eggs');
    fireEvent.change(required(view.getAllByLabelText('Order of Kienyeji Eggs')[0]), { target: { value: '12' } });
    fireEvent.change(view.getByLabelText(/Find an item in the contract/), { target: { value: 'rice' } });
    await view.findAllByText('Rice 25kg');
    fireEvent.change(required(view.getAllByLabelText('Order of Rice 25kg')[0]), { target: { value: '3' } });
    fireEvent.click(view.getByRole('button', { name: 'Order 2 items from this contract' }));
    await waitFor(() => expect(callOff).toHaveBeenCalledWith('c1', [{ contractLineId: 'a', quantity: '12' }, { contractLineId: 'r', quantity: '3' }], '', ''));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/admin/vendors/orders/po1'));
  });

  it('says what is wrong in the page and stays when the contract refuses the order', async () => {
    callOff.mockResolvedValue({ ok: false, error: '“Milk 1L”: only 40 is left on the contract.' });
    const view = render(<ContractCallOff contractId="c1" currency="RWF" ceiling={null} />);
    await view.findAllByText('Milk 1L');
    fireEvent.change(required(view.getAllByLabelText('Order of Milk 1L')[0]), { target: { value: '50' } });
    fireEvent.click(view.getByRole('button', { name: 'Order 1 item from this contract' }));
    expect((await view.findByRole('alert')).textContent).toContain('only 40 is left');
    expect(push).not.toHaveBeenCalled();
  });

  it('writes nothing until something has been asked for', async () => {
    const view = render(<ContractCallOff contractId="c1" currency="RWF" ceiling={null} />);
    await view.findAllByText('Kienyeji Eggs');
    expect((view.getByRole('button', { name: 'Order from this contract' }) as HTMLButtonElement).disabled).toBe(true);
  });
});
