// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CompanyUiConfigProvider } from '@/components/company/CompanyUiConfigProvider';
import { FeedbackHistoryButton } from './FeedbackHistoryButton';
import { FeedbackProvider, useFeedback, type FeedbackApi } from './FeedbackProvider';
import { Tell } from './Tell';
import { useActionFeedback, type ActionAnswer } from './useActionFeedback';

// The animation library is not what these tests are about: a message that is removed is removed at once.
vi.mock('motion/react', async () => {
  const React = await import('react');
  const strip = ({ layout: _l, initial: _i, animate: _a, exit: _e, transition: _t, ...rest }: Record<string, unknown>) => rest;
  return {
    AnimatePresence: ({ children }: { children: React.ReactNode }) => React.createElement(React.Fragment, null, children),
    motion: { div: ({ children, ...props }: Record<string, unknown> & { children?: React.ReactNode }) => React.createElement('div', strip(props), children) },
    useReducedMotion: () => true,
    usePresence: () => [true, undefined],
  };
});

let api: FeedbackApi | null = null;
function Grab() {
  const value = useFeedback();
  useEffect(() => {
    api = value;
  }, [value]);
  return null;
}
const mount = (feedback?: unknown) =>
  render(
    <CompanyUiConfigProvider value={feedback === undefined ? null : { feedback }}>
      <FeedbackProvider>
        <Grab />
        <button type="button">Elsewhere</button>
        <FeedbackHistoryButton />
      </FeedbackProvider>
    </CompanyUiConfigProvider>,
  );
const now = () => {
  if (api === null) throw new Error('not mounted');
  return api;
};

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  api = null;
});

describe('toasts', () => {
  it('tells success as a status and an error as an alert, each with its own word, without moving focus', () => {
    mount();
    const elsewhere = screen.getByRole('button', { name: 'Elsewhere' });
    elsewhere.focus();
    act(() => void now().success('Order saved'));
    act(() => void now().error('Could not send', 'The mail server did not answer.'));
    expect(screen.getByRole('status')).toHaveTextContent('Done');
    expect(screen.getByRole('status')).toHaveTextContent('Order saved');
    expect(screen.getByRole('alert')).toHaveTextContent('Error');
    expect(screen.getByRole('alert')).toHaveTextContent('The mail server did not answer.');
    expect(document.activeElement).toBe(elsewhere);
  });

  it('carries the name a browser test gives a message', () => {
    mount();
    act(() => void now().notify({ kind: 'error', title: 'Could not save', testId: 'save-problem' }));
    expect(screen.getByTestId('save-problem')).toHaveTextContent('Could not save');
  });

  it('lets success go by itself after the company time, and keeps an error until it is closed', () => {
    vi.useFakeTimers();
    mount({ durationMs: { success: 2000 } });
    act(() => void now().success('Saved'));
    act(() => void now().error('Failed'));
    act(() => void vi.advanceTimersByTime(2100));
    expect(screen.queryByText('Saved')).toBeNull();
    expect(screen.getByText('Failed')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Hide this message' }));
    expect(screen.queryByText('Failed')).toBeNull();
  });

  it('waits while the person is reading it', () => {
    vi.useFakeTimers();
    mount({ durationMs: { info: 2000 } });
    act(() => void now().info('Stock updated'));
    const card = screen.getByRole('status');
    fireEvent.mouseEnter(card);
    act(() => void vi.advanceTimersByTime(5000));
    expect(screen.getByText('Stock updated')).toBeTruthy();
    fireEvent.mouseLeave(card);
    act(() => void vi.advanceTimersByTime(2100));
    expect(screen.queryByText('Stock updated')).toBeNull();
  });

  it('shows the same message arriving twice as one message with a count', () => {
    mount();
    act(() => void now().error('Could not save'));
    act(() => void now().error('Could not save'));
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(screen.getByText('2 times')).toBeTruthy();
  });

  it('withdraws a message that was sent twice in one moment, by the id the second call was given', () => {
    mount();
    act(() => {
      now().error('Could not save');
      const second = now().error('Could not save');
      now().dismiss(second);
    });
    expect(screen.queryAllByRole('alert')).toHaveLength(0);
  });

  it('runs a button and closes the message, and shows only as many as the company allows', async () => {
    const user = userEvent.setup();
    const undo = vi.fn();
    mount({ maxVisible: 2 });
    act(() => void now().success('Item deleted', undefined, { actions: [{ label: 'Undo', onSelect: undo }] }));
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(undo).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Item deleted')).toBeNull();
    act(() => {
      void now().info('one');
      void now().info('two');
      void now().info('three');
    });
    expect(screen.queryByText('one')).toBeNull();
    expect(screen.getByText('three')).toBeTruthy();
  });
});

describe('the dialog', () => {
  it('holds the screen for a fatal failure, takes focus, and gives it back on close', async () => {
    const user = userEvent.setup();
    mount();
    const elsewhere = screen.getByRole('button', { name: 'Elsewhere' });
    elsewhere.focus();
    act(() => void now().fatal('Payment could not be completed', 'Nothing was charged.', { reference: 'PAY-42' }));
    const dialog = screen.getByRole('alertdialog', { name: 'Payment could not be completed' });
    expect(dialog).toHaveTextContent('Could not complete');
    expect(dialog).toHaveTextContent('Nothing was charged.');
    expect(dialog.contains(document.activeElement)).toBe(true);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('alertdialog')).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(elsewhere));
  });

  it('confirm answers yes only when the person chooses to go on, and no on Escape', async () => {
    const user = userEvent.setup();
    mount();
    let yes: boolean | null = null;
    act(() => void now().confirm({ title: 'Delete this invoice?', confirmLabel: 'Delete', danger: true }).then((v) => (yes = v)));
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(yes).toBe(true));
    let no: boolean | null = null;
    act(() => void now().confirm({ title: 'Delete another?' }).then((v) => (no = v)));
    await user.keyboard('{Escape}');
    await waitFor(() => expect(no).toBe(false));
  });
});

describe('history', () => {
  it('keeps what has gone, newest first, and opens from the header button', async () => {
    const user = userEvent.setup();
    mount();
    act(() => void now().success('First'));
    act(() => void now().success('Second'));
    for (const hide of screen.getAllByRole('button', { name: 'Hide this message' }).reverse()) fireEvent.click(hide);
    await user.click(screen.getByRole('button', { name: 'Notifications' }));
    const items = screen.getAllByRole('listitem').map((li) => li.textContent);
    expect(items[0]).toContain('Second');
    expect(items[1]).toContain('First');
  });
});

describe('useActionFeedback', () => {
  function Runner({ answer }: { answer: ActionAnswer<number> }) {
    const run = useActionFeedback();
    return (
      <button type="button" onClick={() => void run(() => Promise.resolve(answer), { success: (n) => ({ title: `Saved ${String(n)}` }), failure: 'Could not save' })}>
        go
      </button>
    );
  }
  const view = (answer: ActionAnswer<number>) =>
    render(
      <CompanyUiConfigProvider value={null}>
        <FeedbackProvider>
          <Runner answer={answer} />
        </FeedbackProvider>
      </CompanyUiConfigProvider>,
    );

  it('says what worked', async () => {
    view({ ok: true, data: 3 });
    fireEvent.click(screen.getByRole('button', { name: 'go' }));
    expect(await screen.findByText('Saved 3')).toBeTruthy();
  });
  it('says a failure as an error with the reason, and a refusal as a warning', async () => {
    view({ ok: false, error: 'The name is taken.' });
    fireEvent.click(screen.getByRole('button', { name: 'go' }));
    expect(await screen.findByText('The name is taken.')).toBeTruthy();
    expect(screen.getByRole('alert')).toHaveTextContent('Error');
    cleanup();
    view({ ok: false, error: 'Ask an administrator.', forbidden: true });
    fireEvent.click(screen.getByRole('button', { name: 'go' }));
    expect(await screen.findByText('You are not allowed to do that')).toBeTruthy();
    expect(screen.getByRole('alert')).toHaveTextContent('Warning');
  });
});

describe('Tell', () => {
  function Held({ problem, retry }: { problem: string | null; retry: () => void }) {
    return <Tell kind="error" title={problem} actions={[{ label: 'Try again', onSelect: retry }]} />;
  }
  const hold = (problem: string | null, retry: () => void) => (
    <CompanyUiConfigProvider value={null}>
      <FeedbackProvider>
        <Held problem={problem} retry={retry} />
      </FeedbackProvider>
    </CompanyUiConfigProvider>
  );

  it('shows a held problem once however often the screen draws, runs the latest button, and withdraws the problem when it is cleared', () => {
    const first = vi.fn();
    const second = vi.fn();
    const { rerender } = render(hold('The list could not be loaded.', first));
    rerender(hold('The list could not be loaded.', second));
    rerender(hold('The list could not be loaded.', second));
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(screen.queryByText(/times/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
    rerender(hold(null, second));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('is a plain line when there is no feedback system around', () => {
    render(<Tell kind="error" title="Could not save" />);
    expect(screen.getByRole('alert')).toHaveTextContent('Could not save');
  });
});
