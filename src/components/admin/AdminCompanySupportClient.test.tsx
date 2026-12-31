// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Suspense } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolveSupportConfig, SUPPORT_LIMITS } from '@/config/company-ui';

const save = vi.fn();
vi.mock('@/server/domains/company/actions', () => ({ saveCompanySupportAction: (...a: unknown[]) => save(...a) as unknown }));
vi.mock('@/components/feedback/Tell', () => ({ Tell: ({ title }: { title?: string | null }) => (title ? <p>{title}</p> : null) }));
vi.mock('@/components/ui/autocomplete/ChoicePicker', () => ({ ChoicePicker: ({ label }: { label: string }) => <span>{label}</span> }));

import { AdminCompanySupportClient } from './AdminCompanySupportClient';

afterEach(() => { cleanup(); vi.clearAllMocks(); });

async function show(raw: unknown) {
  const data = resolveSupportConfig(raw);
  await act(() => {
    render(<Suspense fallback={null}><AdminCompanySupportClient supportPromise={Promise.resolve({ ok: true, data }) as never} /></Suspense>);
    return Promise.resolve();
  });
}

describe('the support screen and its limits', () => {
  it('shows how much of each limit is used and keeps guarantees and answers in boxes that grow', async () => {
    await show({ guarantees: [{ text: 'Genuine parts' }] });
    const box = await screen.findByLabelText('Guarantee 1');
    expect(box.tagName).toBe('TEXTAREA');
    expect(screen.getByText(`13 of ${String(SUPPORT_LIMITS.guarantee)}`)).toBeTruthy();
    expect(screen.getByText(`1 of ${String(SUPPORT_LIMITS.guarantees)} used. Each can run to ${String(SUPPORT_LIMITS.guarantee)} characters.`)).toBeTruthy();
  });

  it('never stops the typing quietly: a text over its limit is marked, says by how much, and blocks Save', async () => {
    await show({ guarantees: [{ text: 'Genuine parts' }] });
    const box = await screen.findByLabelText('Guarantee 1');
    fireEvent.change(box, { target: { value: 'x'.repeat(SUPPORT_LIMITS.guarantee + 40) } });
    expect(box.getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByText(`${String(SUPPORT_LIMITS.guarantee + 40)} of ${String(SUPPORT_LIMITS.guarantee)}, shorten by 40`)).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/One text is longer than its limit/)).toBeTruthy();
  });

  it('takes a higher limit from the company, and the same text then saves', async () => {
    await show({ guarantees: [{ text: 'x'.repeat(SUPPORT_LIMITS.guarantee + 40) }], limits: { guarantee: SUPPORT_LIMITS.guarantee + 100 } });
    await screen.findByLabelText('Guarantee 1');
    expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('lets a person change a limit on the screen', async () => {
    await show({ guarantees: [{ text: 'Genuine parts' }] });
    const limit = await screen.findByLabelText('Each guarantee (characters)');
    fireEvent.change(limit, { target: { value: '5' } });
    expect(screen.getByText('13 of 5, shorten by 8')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Back to the shipped limits/ }));
    expect(screen.getByText(`13 of ${String(SUPPORT_LIMITS.guarantee)}`)).toBeTruthy();
  });
});
