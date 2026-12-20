// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DuplicatePanel } from './DuplicatePanel';

afterEach(cleanup);
const message = 'This looks like a payment already made: PV-12 (paid, written 2026-12-12).';

describe('a payment that looks like one already made', () => {
  it('says which one, and gives a person who may not override nothing to send', () => {
    const onSend = vi.fn();
    const { getByRole, queryByText, getByText } = render(<DuplicatePanel message={message} canOverride={false} busy={false} onSend={onSend} onKeep={vi.fn()} />);
    expect(getByRole('alert').textContent).toContain('PV-12');
    expect(queryByText('Send it anyway')).toBeNull();
    expect(getByText('Keep it as a draft')).toBeTruthy();
  });

  it('lets a person who may override send it, but only with a reason', () => {
    const onSend = vi.fn();
    const { getByText, getByLabelText } = render(<DuplicatePanel message={message} canOverride busy={false} onSend={onSend} onKeep={vi.fn()} />);
    const send = getByText('Send it anyway') as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    fireEvent.change(getByLabelText('Why is this a second payment?'), { target: { value: '  A second instalment, agreed on the phone  ' } });
    fireEvent.click(send);
    expect(onSend).toHaveBeenCalledWith('A second instalment, agreed on the phone');
  });
});
