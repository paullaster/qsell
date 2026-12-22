// @vitest-environment jsdom
import { cleanup, render, within } from '@testing-library/react';
import { Suspense } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WithholdingCodesClient } from './WithholdingCodesClient';

vi.mock('@/components/ui/useMediaQuery', () => ({ useMediaQuery: () => true }));
vi.mock('@/server/domains/vendors/payment-terms-actions', () => ({ saveWithholdingCodeAction: vi.fn() }));
afterEach(cleanup);

const done = <T,>(value: T): Promise<T> => Object.assign(Promise.resolve(value), { status: 'fulfilled' as const, value });

describe('withholding tax codes', () => {
  it('lists the codes with their rate and what they are taken on', async () => {
    const codes = [{ id: 'c1', code: 'WHTGOODS3', name: 'Withholding Tax For Goods 3%', ratePercent: '3.00', base: 'net', active: true }, { id: 'c2', code: 'WHTOLD', name: 'Old rate', ratePercent: '5.00', base: 'gross', active: false }];
    const view = render(<Suspense fallback="loading"><WithholdingCodesClient initialPromise={done({ ok: true, data: codes } as never)} /></Suspense>);
    const table = await view.findByRole('table', { name: 'Codes' });
    expect(within(table).getByText('3.00%')).toBeTruthy();
    expect(within(table).getByText('The net amount')).toBeTruthy();
    expect(within(table).getByText('What is paid')).toBeTruthy();
    expect(within(table).getByText('Off')).toBeTruthy();
    expect(within(table).getByRole('button', { name: 'Edit code WHTGOODS3' })).toBeTruthy();
  });

  it('says so when there are no codes', async () => {
    const view = render(<Suspense fallback="loading"><WithholdingCodesClient initialPromise={done({ ok: true, data: [] } as never)} /></Suspense>);
    expect(await view.findByText('No codes yet.')).toBeTruthy();
  });
});
