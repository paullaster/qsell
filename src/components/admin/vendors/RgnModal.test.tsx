// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RgnModal } from './RgnModal';

const back = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ back }) }));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('a received goods note opened over another screen', () => {
  it('is a dialog with the note in it, and closing it goes back to the screen it was opened from', () => {
    const out = render(<RgnModal><p>RGN-2026-00061</p></RgnModal>);
    expect(out.getByRole('dialog', { name: 'Received goods note' })).toBeTruthy();
    expect(out.getByText('RGN-2026-00061')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(back).toHaveBeenCalled();
  });
});
