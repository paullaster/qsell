// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SimpleRegister } from './SimpleRegister';
import type { RegisterSpec } from '@/lib/list-register';

vi.mock('@/components/ui/autocomplete/ChoicePicker', () => ({ ChoicePicker: ({ label }: { label: string }) => <div>{label}</div> }));

type Row = { id: string; name: string };
const spec: RegisterSpec = { sorts: { newest: 'Newest first', name: 'Name A to Z' }, states: { on: 'Open', off: 'Closed' }, kinds: { head: 'Head office' } };
const first = { rows: [{ id: 'a', name: 'Alpha' }, { id: 'b', name: 'Baraka' }] as Row[], nextCursor: null };

function screen(overrides: Partial<Parameters<typeof SimpleRegister<Row, { count: number }>>[0]> = {}) {
  const load = vi.fn((input: { query: string; state: string; cursor: string | null }) =>
    Promise.resolve({ ok: true as const, data: { rows: input.state === 'off' ? [{ id: 'c', name: 'Closed one' }] : first.rows, nextCursor: null } }),
  );
  const loadTotals = vi.fn(() => Promise.resolve({ ok: true as const, data: { count: 2 } }));
  const view = render(
    <SimpleRegister<Row, { count: number }>
      label="Branches"
      spec={spec}
      sources="branch"
      first={first}
      load={load}
      loadTotals={loadTotals}
      tiles={(t) => [{ key: 'count', title: 'Branches', body: <span>{t === null ? '' : t.count}</span> }]}
      views={[{ id: 'all', label: 'All', set: {} }, { id: 'closed', label: 'Closed', set: { state: 'off' } }]}
      columns={() => [{ id: 'name', header: 'Branch', cell: (r) => r.name, card: 'title', sort: { asc: 'name', desc: 'newest' } }]}
      searchPlaceholder="Code or name"
      empty={{ none: 'There are no branches yet.', narrowed: 'No branch matches that.' }}
      header={(downloads) => <div>{downloads}</div>}
      exportBase="/api/x/export"
      {...overrides}
    />,
  );
  return { ...view, load, loadTotals };
}

describe('SimpleRegister', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('shows the rows the server sent without asking again, and the figures over everything matched', async () => {
    const { getByText, load, loadTotals } = screen();
    expect(getByText('Alpha')).toBeTruthy();
    expect(getByText('Baraka')).toBeTruthy();
    expect(load).not.toHaveBeenCalled();
    await waitFor(() => expect(loadTotals).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(getByText('2')).toBeTruthy());
  });

  it('a quick view narrows the list on the server, and the download links carry the same filter', async () => {
    const { getByRole, findByText, container } = screen();
    fireEvent.click(getByRole('button', { name: 'Closed' }));
    expect(await findByText('Closed one')).toBeTruthy();
    const link = [...container.querySelectorAll('a')].find((a) => a.dataset.testid === 'branch-download-csv');
    expect(link?.getAttribute('href')).toBe('/api/x/export?state=off&format=csv');
  });

  it('a search is sent to the server, trimmed, and says when nothing matches', async () => {
    const { getByPlaceholderText, load, findByTestId } = screen();
    load.mockResolvedValueOnce({ ok: true, data: { rows: [], nextCursor: null } });
    await act(async () => {
      fireEvent.change(getByPlaceholderText('Code or name'), { target: { value: '  zzz ' } });
    });
    await waitFor(() => expect(load).toHaveBeenCalledWith(expect.objectContaining({ query: 'zzz', cursor: null })));
    expect(await findByTestId('data-list-empty')).toBeTruthy();
  });

  it('reads the list again when the screen is drawn with fresh data (a window over it saved something)', async () => {
    const { rerender, load } = screen();
    expect(load).not.toHaveBeenCalled();
    const fresh = { rows: [{ id: 'z', name: 'Zed' }], nextCursor: null };
    rerender(
      <SimpleRegister<Row, { count: number }>
        label="Branches"
        spec={spec}
        sources="branch"
        first={fresh}
        load={load}
        loadTotals={() => Promise.resolve({ ok: true as const, data: { count: 1 } })}
        tiles={() => []}
        views={[]}
        columns={() => [{ id: 'name', header: 'Branch', cell: (r) => r.name, card: 'title' }]}
        searchPlaceholder="Code or name"
        empty={{ none: 'none', narrowed: 'narrowed' }}
        header={() => null}
      />,
    );
    await waitFor(() => expect(load).toHaveBeenCalledTimes(1));
  });
});
