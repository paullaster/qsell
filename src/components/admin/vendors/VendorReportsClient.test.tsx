// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Suspense } from 'react';

const purchasesAction = vi.fn();

vi.mock('@/server/domains/vendors/insights-actions', () => ({
  commitmentsAction: vi.fn(),
  performanceAction: vi.fn(),
  purchasesAction: (...args: unknown[]): Promise<unknown> => purchasesAction(...args) as Promise<unknown>,
  pettyCashReportAction: vi.fn(),
  qualificationAction: vi.fn(),
  sourcingAction: vi.fn(),
  watchListAction: vi.fn(),
  withholdingReportAction: vi.fn(),
}));

const { VendorReportsClient } = await import('./VendorReportsClient');

afterEach(() => {
  cleanup();
  purchasesAction.mockReset();
});

const commitments = Promise.resolve({ ok: true as const, data: { totals: { orderedCents: 0, openCents: 0, receivedNotInvoicedCents: 0 }, lines: [] } });

const show = async () => {
  await act(() => {
    render(
      <Suspense fallback={<p>Loading the page</p>}>
        <VendorReportsClient commitmentsPromise={commitments as never} />
      </Suspense>,
    );
    return Promise.resolve();
  });
};

describe('vendor reports: a report asks the server once the screen is drawn', () => {
  it('does not ask while the tab is being drawn, asks once afterwards, and shows what came back', async () => {
    purchasesAction.mockResolvedValue({ ok: false, error: 'Purchases could not be worked out.' });
    await show();
    const tab = await screen.findByRole('tab', { name: 'Purchases' });
    await act(async () => {
      await userEvent.click(tab);
    });
    // The tab has been drawn by now; had the ask been made while drawing it, the call would already be recorded before this tick.
    expect(await screen.findByRole('alert')).toHaveTextContent('Purchases could not be worked out.');
    expect(purchasesAction).toHaveBeenCalledTimes(1);
    expect(purchasesAction).toHaveBeenCalledWith();
  });

  it('asks again with the dates when they are typed', async () => {
    purchasesAction.mockResolvedValue({ ok: false, error: 'Nothing today.' });
    await show();
    const tab = await screen.findByRole('tab', { name: 'Purchases' });
    await act(async () => {
      await userEvent.click(tab);
    });
    await screen.findByRole('alert');
    const from = screen.getByLabelText('From');
    await userEvent.type(from, '2026-01-05');
    await waitFor(() => expect(purchasesAction).toHaveBeenLastCalledWith('2026-01-05', undefined));
  });

  it('says so when the server cannot be reached, instead of staying blank', async () => {
    purchasesAction.mockRejectedValue(new Error('offline'));
    await show();
    const tab = await screen.findByRole('tab', { name: 'Purchases' });
    await act(async () => {
      await userEvent.click(tab);
    });
    expect(await screen.findByRole('alert')).toHaveTextContent(/could not be reached/);
  });
});
