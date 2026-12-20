// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdvanceSteps } from './AdvanceSteps';

afterEach(cleanup);

const all = { create: true, approve: true, pay: true, recover: true, writeOff: true, refund: true };
const facts = (status: string, over: Record<string, unknown> = {}) => ({ status, kind: 'expense', createdBy: 'writer', amount: '1000.00', recovered: '0.00', ...over }) as never;
const show = (status: string, can = all, me = 'other', over: Record<string, unknown> = {}, onStep = vi.fn(() => Promise.resolve(true))) => ({ onStep, ...render(<AdvanceSteps id="a1" facts={facts(status, over)} can={can} me={me} busy={false} onStep={onStep} />) });

describe('the steps on one advance', () => {
  it('sends a draft for approval, for its writer', () => {
    const { getByText, onStep } = show('draft', all, 'writer');
    fireEvent.click(getByText('Send for approval'));
    expect(onStep).toHaveBeenCalledWith('a1', 'submit', '');
  });

  it('offers approval to another person only, and sending back asks for a reason', () => {
    const own = show('pending_approval', all, 'writer');
    expect(own.queryByText('Approve')).toBeNull();
    cleanup();
    const other = show('pending_approval');
    fireEvent.click(other.getByText('Send back'));
    expect((other.getByText('Send it back') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(other.getByLabelText('Why is it sent back?'), { target: { value: 'Amount looks high' } });
    fireEvent.click(other.getByText('Send it back'));
    expect(other.onStep).toHaveBeenCalledWith('a1', 'send_back', 'Amount looks high');
  });

  it('shows nothing to a person with no permission', () => {
    const { container } = show('pending_approval', { create: false, approve: false, pay: false, recover: false, writeOff: false, refund: false });
    expect(container.textContent).toBe('');
  });

  it('on a list, Pay and Record recovery open the advance; on its own page they are left to the page', () => {
    const list = show('approved');
    expect(list.getByText('Pay').getAttribute('href')).toBe('/admin/finance/advances/a1?do=pay');
    cleanup();
    const page = render(<AdvanceSteps id="a1" facts={facts('approved')} can={all} me="other" busy={false} onStep={vi.fn()} onPage />);
    expect(page.queryByText('Pay')).toBeNull();
    expect(page.getByText('Cancel')).toBeTruthy();
  });
});
