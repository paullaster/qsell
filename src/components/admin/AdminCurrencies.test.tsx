// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Suspense } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CurrencyConfig } from '@/types/index';

const create = vi.fn();
const update = vi.fn();
const remove = vi.fn();
vi.mock('@/server/actions', () => ({
  createCurrencyAction: (...a: unknown[]) => create(...a) as unknown,
  updateCurrencyAction: (...a: unknown[]) => update(...a) as unknown,
  deleteCurrencyAction: (...a: unknown[]) => remove(...a) as unknown,
}));
vi.mock('next/link', () => ({ default: ({ children, href, 'aria-label': label, className }: { children: React.ReactNode; href: string; 'aria-label'?: string; className?: string }) => <a href={href} aria-label={label} className={className}>{children}</a> }));
vi.mock('@/components/admin/CountryCurrencies', () => ({ CountryCurrencies: ({ base }: { base: string }) => <section aria-label="Currency by country">{base}</section> }));
// The picker reads the server; here it is a button that chooses the currency of the standard list the test names.
vi.mock('@/components/ui/autocomplete/ChoicePicker', () => ({
  ChoicePicker: ({ label, onChoice }: { label: string; onChoice: (c: { id: string; label: string } | null) => void }) => (
    <button type="button" onClick={() => onChoice({ id: 'USD', label: 'USD' })}>{`Pick ${label}`}</button>
  ),
}));

import { AdminCurrencies } from './AdminCurrencies';

const currency = (over: Partial<CurrencyConfig>): CurrencyConfig => ({ code: 'RWF', name: 'Rwandan Franc', symbol: 'FRw', exchangeRate: 1, isBaseCurrency: true, decimalDigits: 0, symbolPosition: 'prefix', isEnabled: true, updatedAt: '2026-11-01T00:00:00.000Z', ...over });
const list: CurrencyConfig[] = [
  currency({}),
  currency({ code: 'USD', name: 'US Dollar', symbol: '$', exchangeRate: 1 / 1300, decimalDigits: 2, isBaseCurrency: false, financeRate: { rate: '1300.00000000', since: '2026-11-01' } }),
  currency({ code: 'EUR', name: 'Euro', symbol: '€', exchangeRate: 1 / 1500, decimalDigits: 2, isBaseCurrency: false, financeRate: null }),
];

async function show(base: string | null = 'RWF', currencies = list) {
  await act(() => {
    render(
      <Suspense fallback={null}>
        <AdminCurrencies currenciesPromise={Promise.resolve(currencies)} linkPromise={Promise.resolve({ financeBase: base })} onRefreshAll={vi.fn()} />
      </Suspense>,
    );
    return Promise.resolve();
  });
}

const rowOf = (name: string): HTMLElement => {
  const row = screen.getAllByTestId('currency-row').find((r) => r.textContent?.includes(name) === true);
  if (row === undefined) throw new Error(`No row for ${name}`);
  return row;
};

describe('the currencies screen', () => {
  afterEach(() => {
    cleanup();
    create.mockReset();
    update.mockReset();
    remove.mockReset();
  });

  it('names the company’s currency, once, from the one source', async () => {
    await show();
    const own = screen.getByRole('region', { name: 'The company’s currency' });
    expect(own.textContent).toContain('RWF');
    expect(own.textContent).toContain('Rwandan Franc');
  });

  it('says the currency has not been chosen, and offers no way to add one, until it is', async () => {
    await show(null, []);
    expect(screen.getByText('The company’s currency has not been chosen')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Set up the books' }).getAttribute('href')).toBe('/admin/finance');
    expect(screen.queryByRole('button', { name: /Add a currency/ })).toBeNull();
  });

  it('writes no currency of its own anywhere on the page', async () => {
    await show('RWF');
    expect(document.body.textContent).not.toMatch(/\bKES\b/);
  });

  it('says a currency’s rate comes from Finance, with a link to it, and shows that rate in the company’s currency', async () => {
    await show();
    const link = screen.getByRole('link', { name: 'The rate of USD comes from Finance, exchange rates' });
    expect(link.getAttribute('href')).toBe('/admin/finance/exchange-rates');
    expect(screen.getByText(/1 USD = 1300 RWF since 2026-11-01/)).toBeTruthy();
  });

  it('says a currency with no books rate is typed here, and that documents in it cannot be booked yet', async () => {
    await show();
    expect(screen.getByText(/No rate in Finance yet, so documents in EUR cannot be booked/)).toBeTruthy();
    expect(screen.getAllByText(/No rate in Finance yet/)).toHaveLength(1);
  });

  it('does not offer to remove the company’s own currency', async () => {
    await show();
    expect(within(rowOf('Rwandan Franc')).queryByRole('button', { name: /Remove RWF/ })).toBeNull();
    expect(within(rowOf('Euro')).getByRole('button', { name: /Remove EUR/ })).toBeTruthy();
  });

  it('shows the company’s own currency as fixed in its edit dialog', async () => {
    await show();
    fireEvent.click(within(rowOf('Rwandan Franc')).getByTitle('Edit currency'));
    expect(screen.getByText(/is the company’s own currency. Its rate is always 1/)).toBeTruthy();
    expect((screen.getByRole('checkbox', { name: /Switched on/ }) as HTMLInputElement).disabled).toBe(true);
  });

  it('does not let a currency whose rate comes from Finance be given a rate here', async () => {
    await show();
    fireEvent.click(within(rowOf('US Dollar')).getByTitle('Edit currency'));
    const note = screen.getByRole('note', { name: 'Where this rate comes from' });
    expect(note.textContent).toContain('1 USD = 1300 RWF, from 2026-11-01');
    expect(within(note).getByRole('link', { name: 'Finance, exchange rates' }).getAttribute('href')).toBe('/admin/finance/exchange-rates');
    expect(screen.queryByPlaceholderText('0.00')).toBeNull();
  });

  it('lets a rate be typed for a currency Finance has no rate for', async () => {
    await show();
    fireEvent.click(within(rowOf('Euro')).getByTitle('Edit currency'));
    expect(screen.queryByRole('note', { name: 'Where this rate comes from' })).toBeNull();
    expect(screen.getByPlaceholderText('0.00')).toBeTruthy();
  });

  it('adds a currency chosen from the standard list: its name, symbol and digits come with it, the person gives the rate', async () => {
    create.mockResolvedValue({ ok: true, data: list[1] });
    await show('RWF', [list[0]]);
    fireEvent.click(screen.getByRole('button', { name: /Add a currency/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Pick Currency' }));
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('US Dollar');
    expect((screen.getByLabelText('Symbol') as HTMLInputElement).value).toBe('$');
    expect((screen.getByLabelText('Digits after the point') as HTMLInputElement).value).toBe('2');
    fireEvent.change(screen.getByLabelText('RWF for one USD'), { target: { value: '1300' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add currency' }));
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    const sent = create.mock.calls[0]?.[0] as CurrencyConfig;
    expect(sent.code).toBe('USD');
    expect(sent.exchangeRate).toBeCloseTo(1 / 1300, 10);
    expect(sent.isBaseCurrency).toBe(false);
  });

  it('asks for the rate before adding a currency', async () => {
    await show('RWF', [list[0]]);
    fireEvent.click(screen.getByRole('button', { name: /Add a currency/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Pick Currency' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add currency' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Enter how many RWF one USD is worth');
    expect(create).not.toHaveBeenCalled();
  });

  it('says what the server refused', async () => {
    update.mockResolvedValue({ ok: false, error: 'EUR is refused.' });
    await show();
    fireEvent.click(within(rowOf('Euro')).getByTitle('Edit currency'));
    fireEvent.change(screen.getByLabelText('RWF for one EUR'), { target: { value: '1500' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect((await screen.findByRole('alert')).textContent).toBe('EUR is refused.');
  });
});
