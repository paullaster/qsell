// @vitest-environment jsdom
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const refresh = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh, push: vi.fn() }) }));
vi.mock('next/link', () => ({ default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }));

import { ApproverStanding } from './ApproverStanding';

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
const waiting = { state: 'waiting' as const, waitingOn: ['Alice Boss', 'Bob Chief'], decidesInInbox: false };

describe('where a document sent for approval stands', () => {
  it('names the people it is waiting for, and offers no way to approve it here', () => {
    const view = render(<ApproverStanding standing={waiting} canRecall={false} recall={vi.fn()} />);
    expect(view.getByRole('status').textContent).toContain('Waiting for Alice Boss, Bob Chief.');
    expect(view.queryByRole('button')).toBeNull();
  });

  it('points an approver to their inbox, where the decision is made', () => {
    const view = render(<ApproverStanding standing={{ ...waiting, decidesInInbox: true }} canRecall={false} recall={vi.fn()} />);
    expect(view.getByRole('link', { name: 'Decide it in your Approvals inbox' }).getAttribute('href')).toBe('/admin/approvals');
  });

  it('gives the sender one button, Recall, which takes it back and refreshes the screen', async () => {
    const recall = vi.fn().mockResolvedValue({ ok: true });
    const view = render(<ApproverStanding standing={waiting} canRecall recall={recall} />);
    fireEvent.click(view.getByRole('button', { name: 'Recall' }));
    await waitFor(() => expect(recall).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(view.getAllByRole('status').some((n) => n.textContent === 'Recalled. It is a draft again.')).toBe(true);
  });

  it('says in the page why a recall was refused, and keeps the document where it is', async () => {
    const recall = vi.fn().mockResolvedValue({ ok: false, error: 'An approver has already approved it and it has moved on, so it can no longer be recalled.' });
    const view = render(<ApproverStanding standing={waiting} canRecall recall={recall} />);
    fireEvent.click(view.getByRole('button', { name: 'Recall' }));
    expect((await view.findByRole('alert')).textContent).toContain('can no longer be recalled');
    expect(refresh).not.toHaveBeenCalled();
  });

  it('offers Recall alone, with no waiting line, where no workflow covers the document', () => {
    const view = render(<ApproverStanding standing={{ state: 'fixed', waitingOn: [], decidesInInbox: false }} canRecall recall={vi.fn()} />);
    expect(view.queryByText(/Waiting for/)).toBeNull();
    expect(view.getByRole('button', { name: 'Recall' })).toBeTruthy();
  });

  it('shows nothing to a person who is neither waiting nor the sender', () => {
    const view = render(<ApproverStanding standing={{ state: 'fixed', waitingOn: [], decidesInInbox: false }} canRecall={false} recall={vi.fn()} />);
    expect(view.container.textContent).toBe('');
  });
});
