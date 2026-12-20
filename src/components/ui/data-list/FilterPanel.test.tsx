// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FilterPanel } from './ListParts';

afterEach(cleanup);
const props = { search: '', onSearch: vi.fn(), searchPlaceholder: 'Find an order number', inUse: 0, onClear: vi.fn() };

describe('FilterPanel', () => {
  it('draws no empty row of buttons when there is nothing to put in it', () => {
    const { container } = render(<FilterPanel {...props} />);
    expect(container.querySelectorAll('section > div')).toHaveLength(1);
  });

  it('offers Clear all once something is typed', () => {
    const { getByText } = render(<FilterPanel {...props} search="PO-1" />);
    expect(getByText('Clear all')).toBeTruthy();
  });

  it('compact is just a labelled search box that clears itself', () => {
    const onClear = vi.fn();
    const { getByLabelText, getByText, queryByText, rerender } = render(<FilterPanel {...props} compact onClear={onClear} />);
    expect(getByLabelText('Search')).toBeTruthy();
    expect(queryByText('Clear')).toBeNull();
    rerender(<FilterPanel {...props} compact search="PO" onClear={onClear} />);
    fireEvent.click(getByText('Clear'));
    expect(onClear).toHaveBeenCalled();
  });
});
