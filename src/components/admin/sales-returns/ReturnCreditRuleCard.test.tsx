// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ReturnCreditRuleCard } from './ReturnCreditRuleCard';

const read = vi.fn();
const write = vi.fn();
vi.mock('@/server/domains/finance/receivables/actions', () => ({
  returnCreditRuleAction: (...a: unknown[]) => read(...a) as unknown,
  setReturnCreditRuleAction: (...a: unknown[]) => write(...a) as unknown,
}));
vi.mock('@/components/ui/autocomplete/ChoicePicker', () => ({
  ChoicePicker: (props: {
    label: string;
    choice: { label: string } | null;
    disabled?: boolean;
    onChoice: (c: { id: string; label: string }) => void;
  }) => (
    <button
      type="button"
      aria-label={props.label}
      disabled={props.disabled}
      onClick={() =>
        props.onChoice({ id: 'on_acceptance', label: 'As soon as the return is accepted' })
      }
    >
      {props.choice?.label}
    </button>
  ),
}));

beforeEach(() => {
  read.mockReset();
  write.mockReset();
});
afterEach(cleanup);

describe('the rule for when a return is credited', () => {
  it('shows the rule in force and saves a change', async () => {
    read.mockResolvedValue({ ok: true, data: { mode: 'when_goods_counted', canEdit: true } });
    write.mockResolvedValue({ ok: true, data: { mode: 'on_acceptance' } });
    render(<ReturnCreditRuleCard />);
    expect(await screen.findByText('Once the goods are counted back in')).toBeTruthy();
    const save = screen.getByRole<HTMLButtonElement>('button', { name: 'Save rule' });
    expect(save.disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'A return is credited' }));
    expect(save.disabled).toBe(false);
    fireEvent.click(save);
    await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/Saved/));
    expect(write).toHaveBeenCalledWith('on_acceptance');
  });

  it('shows a refusal as an alert', async () => {
    read.mockResolvedValue({ ok: true, data: { mode: 'when_goods_counted', canEdit: true } });
    write.mockResolvedValue({ ok: false, error: 'Apply a chart of accounts first.' });
    render(<ReturnCreditRuleCard />);
    await screen.findByText('Once the goods are counted back in');
    fireEvent.click(screen.getByRole('button', { name: 'A return is credited' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save rule' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/chart of accounts/));
  });

  it('shows the rule but no save for someone who may not change settings', async () => {
    read.mockResolvedValue({ ok: true, data: { mode: 'on_acceptance', canEdit: false } });
    render(<ReturnCreditRuleCard />);
    expect(await screen.findByText('As soon as the return is accepted')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save rule' })).toBeNull();
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'A return is credited' }).disabled,
    ).toBe(true);
  });

  it('is not shown when the rule cannot be read', async () => {
    read.mockResolvedValue({ ok: false, error: 'No' });
    const { container } = render(<ReturnCreditRuleCard />);
    await waitFor(() => expect(read).toHaveBeenCalled());
    expect(container.textContent).toBe('');
  });
});
