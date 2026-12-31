// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Suspense } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CompanyUiConfigProvider } from '@/components/company/CompanyUiConfigProvider';
import { FeedbackProvider } from '@/components/feedback/FeedbackProvider';
import { LoadingProvider } from '@/components/loading/LoadingProvider';
import { DEFAULT_FEEDBACK_SETTINGS } from '@/config/company-ui/feedback';
import { DEFAULT_LOADING_SETTINGS } from '@/config/company-ui/loading';

const save = vi.hoisted(() => vi.fn());
vi.mock('@/server/domains/company/actions', () => ({ saveCompanyMessagesAction: save }));
vi.mock('motion/react', async () => {
  const React = await import('react');
  return {
    AnimatePresence: ({ children }: { children: React.ReactNode }) => React.createElement(React.Fragment, null, children),
    motion: {
      div: ({ children, layout: _l, initial: _i, animate: _a, exit: _e, transition: _t, ...rest }: Record<string, unknown> & { children?: React.ReactNode }) => React.createElement('div', rest, children),
    },
    useReducedMotion: () => true,
    usePresence: () => [true, undefined],
  };
});

const { CompanyMessagesClient } = await import('./CompanyMessagesClient');

afterEach(() => {
  cleanup();
  save.mockReset();
});

const view = async () => {
  const messagesPromise = Promise.resolve({ ok: true as const, data: { feedback: DEFAULT_FEEDBACK_SETTINGS, loading: DEFAULT_LOADING_SETTINGS } });
  await act(async () => {
    render(
    <CompanyUiConfigProvider value={null}>
      <FeedbackProvider>
        <LoadingProvider>
          <Suspense fallback={null}>
            <CompanyMessagesClient messagesPromise={messagesPromise} />
          </Suspense>
        </LoadingProvider>
      </FeedbackProvider>
    </CompanyUiConfigProvider>,
    );
    await messagesPromise;
  });
};

describe('the messages and loading settings screen', () => {
  it('sends what was changed, and tells the person it was saved', async () => {
    const user = userEvent.setup();
    save.mockImplementation((form: { feedback: typeof DEFAULT_FEEDBACK_SETTINGS; loading: typeof DEFAULT_LOADING_SETTINGS }) => Promise.resolve({ ok: true, data: form }));
    await view();
    await user.click(await screen.findByLabelText('Top centre'));
    const errorTime = screen.getByLabelText('Error (seconds)');
    fireEvent.change(errorTime, { target: { value: '12' } });
    await user.click(screen.getByLabelText('Play a short sound for a warning or an error'));
    await user.click(screen.getByRole('button', { name: 'Save settings' }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    const sent = save.mock.calls[0]?.[0] as { feedback: typeof DEFAULT_FEEDBACK_SETTINGS };
    expect(sent.feedback).toMatchObject({ position: 'top-center', sound: true, durationMs: { error: 12_000, success: 4000 } });
    expect(await screen.findByText('Message and loading settings saved')).toBeTruthy();
  });

  it('says why when saving fails', async () => {
    const user = userEvent.setup();
    save.mockResolvedValue({ ok: false, error: 'You are not allowed to change this.' });
    await view();
    await user.click(await screen.findByRole('button', { name: 'Save settings' }));
    expect(await screen.findByText('You are not allowed to change this.')).toBeTruthy();
    expect(screen.getByRole('alert')).toHaveTextContent('Could not save the settings');
  });

  it('shows a sample of each kind', async () => {
    const user = userEvent.setup();
    await view();
    await user.click(await screen.findByRole('button', { name: 'Warning' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Credit limit nearly reached');
    await user.click(screen.getByRole('button', { name: 'Dialog' }));
    expect(screen.getByRole('alertdialog', { name: 'Payment could not be completed' })).toBeTruthy();
  });
});
