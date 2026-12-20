// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { Suspense } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdvanceRulesClient } from './AdvanceRulesClient';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('@/server/domains/finance/advances/advance-actions', () => ({ saveAdvanceRulesAction: vi.fn() }));
vi.mock('@/components/ui/autocomplete/ChoicePicker', () => ({ ChoicePicker: ({ label }: { label: string }) => <div>{label}</div> }));
afterEach(cleanup);

/** A promise React can read at once: `use` takes a fulfilled one without suspending. */
const done = <T,>(value: T): Promise<T> => Object.assign(Promise.resolve(value), { status: 'fulfilled' as const, value });

const view = (settings: boolean, accountLabel: string | null = '1450 Staff advances') => done({ ok: true, data: { rules: { accountId: accountLabel === null ? null : 'g1', accountLabel, salaryLimit: '50000.00', expenseLimit: '20000.00', retireDays: 14 }, can: { settings } } } as never);
const show = async (settings: boolean, label?: string | null) => {
  const v = render(<Suspense fallback="loading"><AdvanceRulesClient viewPromise={view(settings, label)} /></Suspense>);
  await v.findByRole('heading', { name: 'Advance rules' });
  return v;
};

describe('the advance rules', () => {
  it('lets a person with the permission change them', async () => {
    const v = await show(true);
    expect(v.getByText('Save the rules')).toBeTruthy();
    expect((v.getByLabelText('Most for a salary advance') as HTMLInputElement).value).toBe('50000.00');
    expect((v.getByLabelText('Days to account for an expense advance') as HTMLInputElement).value).toBe('14');
  });

  it('shows them read-only to anyone else, with no stand-in where the account is not chosen', async () => {
    const v = await show(false, null);
    expect(v.queryByText('Save the rules')).toBeNull();
    expect((v.getByLabelText('Most for an expense advance') as HTMLInputElement).disabled).toBe(true);
    expect(v.container.textContent).not.toMatch(/not chosen|N\/A|None/i);
  });
});
