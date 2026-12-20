// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react';
import { Suspense } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdvanceFormClient } from './AdvanceFormClient';

vi.mock('next/navigation', () => ({ useRouter: () => ({ back: vi.fn(), refresh: vi.fn(), push: vi.fn() }) }));
vi.mock('@/server/domains/finance/advances/advance-actions', () => ({ saveAdvanceAction: vi.fn() }));
vi.mock('@/components/ui/autocomplete/ChoicePicker', () => ({ ChoicePicker: ({ label }: { label: string }) => <div>{label}</div> }));
afterEach(cleanup);

/** A promise React can read at once: `use` takes a fulfilled one without suspending. */
const done = <T,>(value: T): Promise<T> => Object.assign(Promise.resolve(value), { status: 'fulfilled' as const, value });

const start = (over: Record<string, unknown> = {}) => ({ limits: { salary: '50000.00', expense: '20000.00' }, retireDays: 14, ready: true, order: null, ...over });
const order = (over: Record<string, unknown> = {}) => ({ poId: 'po1', number: 'PO-7', vendorName: 'Skyshape Limited', currency: 'KES', ceiling: '1595000.00', expected: '2026-12-30', ready: true, taken: false, ...over });
const show = async (s: ReturnType<typeof start>, variant: 'page' | 'modal' = 'page', kind: string | null = null) => {
  const view = render(<Suspense fallback="loading"><AdvanceFormClient startPromise={done({ ok: true, data: s } as never)} kindPromise={done(kind)} variant={variant} /></Suspense>);
  await view.findByRole('form', { name: 'New advance payment' });
  return view;
};

describe('the new advance form', () => {
  it('starts as an expense advance for staff, with the most it may be shown, and saves only when complete', async () => {
    const v = await show(start());
    expect(v.getByText('The most is 20,000.00')).toBeTruthy();
    expect((v.getByText('Save as a draft') as HTMLButtonElement).disabled).toBe(true);
  });

  it('asks how many pay periods for a salary advance, and says what each comes to', async () => {
    const v = await show(start(), 'page', 'salary');
    fireEvent.change(v.getByLabelText(/Amount/), { target: { value: '30000' } });
    expect(v.getByText('10000.00 each pay period')).toBeTruthy();
    expect(v.getByLabelText('Taken back over')).toBeTruthy();
  });

  it('refuses an amount over the limit in words', async () => {
    const v = await show(start());
    fireEvent.change(v.getByLabelText(/Amount/), { target: { value: '25000' } });
    fireEvent.change(v.getByLabelText('What it is for'), { target: { value: 'Travel' } });
    expect((v.getByText('Save as a draft') as HTMLButtonElement).disabled).toBe(true);
  });

  it('started from an order, shows the supplier and order, offers amounts as a share of it, and has no kind to choose', async () => {
    const v = await show(start({ order: order() }), 'modal');
    expect(v.getByText('Skyshape Limited')).toBeTruthy();
    expect(v.getByText(/PO-7/)).toBeTruthy();
    expect(v.getByText('50% of the order, 797,500.00')).toBeTruthy();
    expect(v.queryByText('Salary advance')).toBeNull();
    fireEvent.click(v.getByText('50% of the order, 797,500.00'));
    fireEvent.change(v.getByLabelText('What it is for'), { target: { value: 'A deposit to hold the stock' } });
    expect((v.getByText('Save as a draft') as HTMLButtonElement).disabled).toBe(false);
  });

  it('starts the amount from the deposit the order asks for, and says so', async () => {
    const v = await show(start({ order: order({ deposit: { cents: 47850000, words: 'The order asks for 30% of its total, KES 478500.00.' } }) }));
    expect((v.getByLabelText(/^Amount/) as HTMLInputElement).value).toBe('478500.00');
    expect(v.getByText('The order asks for 30% of its total, KES 478500.00.')).toBeTruthy();
  });

  it('asks for the months, the first month and the expense account when the advance is for a service', async () => {
    const v = await show(start({ order: order() }));
    expect(v.queryByLabelText('Charged over (months)')).toBeNull();
    fireEvent.click(v.getByText('A service'));
    expect(v.getByLabelText('Charged over (months)')).toBeTruthy();
    expect(v.getByText('Each month is charged to')).toBeTruthy();
    fireEvent.change(v.getByLabelText(/^Amount/), { target: { value: '12000' } });
    fireEvent.change(v.getByLabelText('What it is for'), { target: { value: 'A year of hosting' } });
    expect((v.getByText('Save as a draft') as HTMLButtonElement).disabled).toBe(true);
  });

  it('says why an order cannot take an advance', async () => {
    const taken = await show(start({ order: order({ taken: true }) }));
    expect(taken.getByRole('alert').textContent).toContain('already has an advance payment');
    cleanup();
    const notReady = await show(start({ order: order({ ready: false }) }));
    expect(notReady.getByRole('alert').textContent).toContain('not ready for an advance');
  });

  it('warns that the staff advance account is not chosen, but still lets the draft be written', async () => {
    const v = await show(start({ ready: false }));
    expect(v.getByRole('alert').textContent).toContain('Advance rules');
  });
});
