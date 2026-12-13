// @vitest-environment jsdom
import { cleanup, fireEvent, render, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DataList, type Column } from './DataList';

type Row = { id: string; number: string; vendor: string; note: string | null; total: string };
const rows: Row[] = [
  { id: 'a', number: 'PO-1', vendor: 'Alpha', note: 'Urgent', total: '100.00' },
  { id: 'b', number: 'PO-2', vendor: 'Baraka', note: null, total: '250.00' },
];
const columns: Column<Row>[] = [
  {
    id: 'number',
    header: 'Order',
    cell: (r) => r.number,
    card: 'title',
    sort: { asc: 'oldest', desc: 'newest' },
  },
  { id: 'vendor', header: 'Vendor', cell: (r) => r.vendor, card: 'subtitle' },
  { id: 'note', header: 'Note', cell: (r) => r.note },
  { id: 'total', header: 'Total', cell: (r) => r.total, align: 'right', card: 'end' },
];

const screen = (wide: boolean) =>
  vi.stubGlobal('matchMedia', () => ({
    matches: wide,
    addEventListener() {},
    removeEventListener() {},
  }));

describe('DataList', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('draws a table on a wide screen and cards on a small one, from the same columns, one at a time', () => {
    screen(true);
    const wide = render(
      <DataList
        label="Purchase orders"
        rows={rows}
        rowKey={(r) => r.id}
        columns={columns}
        href={(r) => `/o/${r.id}`}
        empty="None"
      />,
    );
    const table = wide.getByRole('table', { name: 'Purchase orders' });
    expect(within(table).getAllByRole('row')).toHaveLength(3);
    expect(within(table).getByRole('link', { name: 'PO-1' }).getAttribute('href')).toBe('/o/a');
    expect(wide.queryByRole('list', { name: 'Purchase orders' })).toBeNull();
    cleanup();
    screen(false);
    const small = render(
      <DataList
        label="Purchase orders"
        rows={rows}
        rowKey={(r) => r.id}
        columns={columns}
        href={(r) => `/o/${r.id}`}
        empty="None"
      />,
    );
    const cards = small.getByRole('list', { name: 'Purchase orders' });
    expect(within(cards).getAllByRole('listitem')).toHaveLength(2);
    expect(within(cards).getByText('Alpha')).toBeTruthy();
    expect(within(cards).getByText('250.00')).toBeTruthy();
    expect(small.queryByRole('table')).toBeNull();
  });

  it('leaves a missing detail out of a card instead of writing a stand-in', () => {
    screen(false);
    const view = render(
      <DataList
        label="Purchase orders"
        rows={rows}
        rowKey={(r) => r.id}
        columns={columns}
        empty="None"
      />,
    );
    const cards = view.getByRole('list', { name: 'Purchase orders' });
    const second = within(cards).getAllByRole('listitem')[1];
    expect(second?.textContent).not.toMatch(/Note|N\/A|—/);
    expect(within(cards).getAllByRole('listitem')[0]?.textContent).toContain('Urgent');
  });

  it('ticks rows and the whole page', () => {
    screen(true);
    const onToggle = vi.fn();
    const onToggleAll = vi.fn();
    const view = render(
      <DataList
        label="Orders"
        rows={rows}
        rowKey={(r) => r.id}
        columns={columns}
        selection={{ ids: new Set(['a']), onToggle, onToggleAll }}
        selectLabel={(r) => `Select ${r.number}`}
        empty="None"
      />,
    );
    const table = view.getByRole('table', { name: 'Orders' });
    fireEvent.click(within(table).getByLabelText('Select PO-2'));
    expect(onToggle).toHaveBeenCalledWith('b');
    expect((within(table).getByLabelText('Select PO-1') as HTMLInputElement).checked).toBe(true);
    fireEvent.click(within(table).getByLabelText(/Select every row/));
    expect(onToggleAll).toHaveBeenCalled();
  });

  it('sorts from a head: the first click asks for one way, the next for the other', () => {
    screen(true);
    const onSort = vi.fn();
    const view = render(
      <DataList
        label="Orders"
        rows={rows}
        rowKey={(r) => r.id}
        columns={columns}
        sort="oldest"
        onSort={onSort}
        empty="None"
      />,
    );
    const head = view.getByRole('columnheader', { name: /Order/ });
    expect(head.getAttribute('aria-sort')).toBe('ascending');
    fireEvent.click(within(head).getByRole('button'));
    expect(onSort).toHaveBeenCalledWith('newest');
  });

  it("says what is wrong with no rows: loading, or empty in the screen's own words", () => {
    screen(true);
    const loading = render(
      <DataList
        label="Orders"
        rows={[]}
        rowKey={(r: Row) => r.id}
        columns={columns}
        loading
        empty="None"
      />,
    );
    expect(loading.getByTestId('data-list-loading')).toBeTruthy();
    cleanup();
    const none = render(
      <DataList
        label="Orders"
        rows={[]}
        rowKey={(r: Row) => r.id}
        columns={columns}
        empty="No order matches that."
      />,
    );
    expect(none.getByTestId('data-list-empty').textContent).toBe('No order matches that.');
  });

  it('offers more when there is a next page', () => {
    screen(true);
    const onMore = vi.fn();
    const view = render(
      <DataList
        label="Orders"
        rows={rows}
        rowKey={(r) => r.id}
        columns={columns}
        onMore={onMore}
        empty="None"
      />,
    );
    fireEvent.click(view.getByRole('button', { name: 'Show more' }));
    expect(onMore).toHaveBeenCalled();
  });
});
