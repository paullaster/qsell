// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

const verify = vi.fn();
vi.mock('@/server/domains/auth/actions', () => ({ verifyEmailAction: (input: { token: string }) => verify(input) as Promise<unknown> }));

import { VerifyEmailStatus } from './VerifyEmailStatus';

afterEach(() => {
  cleanup();
  verify.mockReset();
});

describe('VerifyEmailStatus', () => {
  it('sends a confirmed vendor to the vendor sign-in', async () => {
    verify.mockResolvedValue({ ok: true, vendor: true });
    render(<VerifyEmailStatus token="t" />);
    const link = await screen.findByRole('link', { name: 'Sign in to the vendor portal' });
    expect(link.getAttribute('href')).toBe('/vendor/login?confirmed=1');
    expect(screen.getByText(/vendor account is active/i)).toBeTruthy();
  });

  it('sends anyone else to the shop sign-in', async () => {
    verify.mockResolvedValue({ ok: true, vendor: false });
    render(<VerifyEmailStatus token="t" />);
    const link = await screen.findByRole('link', { name: 'Sign in' });
    expect(link.getAttribute('href')).toBe('/login');
  });
});
