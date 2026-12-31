// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ActivityDisclosure, type ActivityPage } from './ActivityDisclosure';

afterEach(cleanup);

const item = (n: number) => ({
  id: String(n),
  at: `2026-12-${String(10 + n).padStart(2, '0')}T08:00:00.000Z`,
  when: `${10 + n} Dec 2026`,
  title: `Step ${n}`,
  tone: 'neutral' as const,
});
const page = (items: number[], next: number | null): ActivityPage<number> => ({
  ok: true,
  items: items.map(item),
  next,
});

describe('ActivityDisclosure', () => {
  it('is closed and asks the server for nothing until it is opened', () => {
    const load = vi.fn();
    render(<ActivityDisclosure label="History" empty="Nothing yet." load={load} />);
    expect(screen.getByRole('button', { name: /Activity/ }).getAttribute('aria-expanded')).toBe(
      'false',
    );
    expect(screen.queryByRole('list', { name: 'History' })).toBeNull();
    expect(load).not.toHaveBeenCalled();
  });

  it('loads the first page once when opened, newest first, and does not load again when closed and reopened', async () => {
    const load = vi.fn().mockResolvedValue(page([1, 2], null));
    render(<ActivityDisclosure label="History" empty="Nothing yet." load={load} />);
    const head = screen.getByRole('button', { name: /Activity/ });
    fireEvent.click(head);
    await waitFor(() => expect(screen.getByText('Step 2')).toBeTruthy());
    expect(load).toHaveBeenCalledTimes(1);
    expect(load).toHaveBeenCalledWith(null);
    const titles = screen.getAllByText(/^Step /).map((e) => e.textContent);
    expect(titles).toEqual(['Step 2', 'Step 1']);
    fireEvent.click(head);
    expect(screen.queryByText('Step 2')).toBeNull();
    fireEvent.click(head);
    expect(screen.getByText('Step 2')).toBeTruthy();
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('shows more from the cursor it was given and stops offering it at the end', async () => {
    const load = vi
      .fn()
      .mockResolvedValueOnce(page([3, 4], 7))
      .mockResolvedValueOnce(page([1, 2], null));
    render(<ActivityDisclosure<number> label="History" empty="Nothing yet." load={load} />);
    fireEvent.click(screen.getByRole('button', { name: /Activity/ }));
    await waitFor(() => expect(screen.getByText('Step 4')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
    await waitFor(() => expect(screen.getByText('Step 1')).toBeTruthy());
    expect(load).toHaveBeenLastCalledWith(7);
    expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull();
  });

  it('says plainly when there is nothing, and says what failed with a way to try again', async () => {
    const load = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, error: 'Could not load it.' })
      .mockResolvedValueOnce(page([], null));
    render(<ActivityDisclosure label="History" empty="Nothing yet." load={load} />);
    fireEvent.click(screen.getByRole('button', { name: /Activity/ }));
    await waitFor(() => expect(screen.getByText('Could not load it.')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.getByText('Nothing yet.')).toBeTruthy());
    expect(load).toHaveBeenCalledTimes(2);
  });
});
