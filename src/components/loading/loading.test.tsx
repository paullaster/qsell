// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CompanyUiConfigProvider } from '@/components/company/CompanyUiConfigProvider';
import { FeedbackProvider } from '@/components/feedback/FeedbackProvider';
import { LoadingProvider, useLoading, type LoadingApi } from './LoadingProvider';
import { PendingButton } from './PendingButton';
import { internalDestination, TopProgressBar } from './TopProgressBar';
import { useRunAction } from './useRunAction';

const nav = vi.hoisted(() => ({ pathname: '/shop', search: '' }));
vi.mock('next/navigation', () => ({ usePathname: () => nav.pathname, useSearchParams: () => new URLSearchParams(nav.search) }));

let loading: LoadingApi | null = null;
function Grab() {
  const api = useLoading();
  useEffect(() => {
    loading = api;
  }, [api]);
  return null;
}
const wrap = (settings: unknown, ui: React.ReactNode) => (
  <CompanyUiConfigProvider value={settings === undefined ? null : { loading: settings }}>
    <FeedbackProvider>
      <LoadingProvider>
        <Grab />
        {ui}
      </LoadingProvider>
    </FeedbackProvider>
  </CompanyUiConfigProvider>
);
const begin = (words?: string) => {
  if (loading === null) throw new Error('not mounted');
  return loading.begin(words);
};

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  loading = null;
});

describe('the screen loader', () => {
  it('shows nothing for quick work, then the veil with its words once the delay has passed', () => {
    render(wrap({ delayMs: 200, minVisibleMs: 400 }, null));
    let end: () => void = () => undefined;
    act(() => {
      end = begin('Saving the invoice…');
    });
    act(() => void vi.advanceTimersByTime(100));
    expect(screen.queryByText('Saving the invoice…')).toBeNull();
    act(() => void vi.advanceTimersByTime(150));
    expect(screen.getByText('Saving the invoice…')).toBeTruthy();
    act(() => end());
    act(() => void vi.advanceTimersByTime(100));
    expect(screen.getByText('Saving the invoice…')).toBeTruthy();
    act(() => void vi.advanceTimersByTime(400));
    expect(screen.queryByText('Saving the invoice…')).toBeNull();
  });

  it('never flashes for work that ends inside the delay', () => {
    render(wrap({ delayMs: 200 }, null));
    act(() => begin('Working…')());
    act(() => void vi.advanceTimersByTime(1000));
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('shows nothing at all when the company has switched it off', () => {
    render(wrap({ screenLoader: false, delayMs: 0 }, null));
    act(() => void begin('Working…'));
    act(() => void vi.advanceTimersByTime(1000));
    expect(screen.queryByRole('status')).toBeNull();
  });
});

describe('the button that started the work', () => {
  it('shows a spinner and its words, and cannot be pressed twice', () => {
    const onClick = vi.fn();
    render(
      <PendingButton pending pendingLabel="Saving…" onClick={onClick}>
        Save
      </PendingButton>,
    );
    const button = screen.getByRole('button', { name: 'Saving…' });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute('aria-busy', 'true');
    fireEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });
  it('is an ordinary button when nothing is running', () => {
    render(<PendingButton pending={false}>Save</PendingButton>);
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
  });
});

describe('useRunAction', () => {
  it('tells the result through the feedback system and shows the veil for blocking work', async () => {
    vi.useRealTimers();
    let release: (v: { ok: true; data: number }) => void = () => undefined;
    const slow = () => new Promise<{ ok: true; data: number }>((resolve) => (release = resolve));
    function Screen() {
      const { run, pending } = useRunAction();
      return (
        <PendingButton pending={pending} onClick={() => void run(slow, { working: 'Saving…', success: 'Saved' })}>
          Save
        </PendingButton>
      );
    }
    render(wrap({ delayMs: 0, minVisibleMs: 0 }, <Screen />));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Saving…', { selector: 'p' })).toBeTruthy();
    await act(() => {
      release({ ok: true, data: 1 });
      return Promise.resolve();
    });
    expect(await screen.findByText('Saved')).toBeTruthy();
  });
});

describe('the top bar', () => {
  const here = new URL(`${window.location.origin}/shop`);
  const link = (href: string, extra: Partial<HTMLAnchorElement> = {}) => Object.assign(document.createElement('a'), { href, ...extra });

  it('reads which links open another page of this site', () => {
    expect(internalDestination(link(`${here.origin}/cart`), here)).toBe('/cart');
    expect(internalDestination(link('/cart?x=1'), here)).toBe('/cart?x=1');
    expect(internalDestination(link(`${here.origin}/shop`), here)).toBeNull();
    expect(internalDestination(link('https://other.test/cart'), here)).toBeNull();
    expect(internalDestination(link('/cart', { target: '_blank' }), here)).toBeNull();
  });

  it('appears after the delay for a link click and goes when the address changes', () => {
    const { container, rerender } = render(wrap({ delayMs: 100 }, <TopProgressBar />));
    const a = document.createElement('a');
    a.href = '/cart';
    document.body.append(a);
    act(() => void a.dispatchEvent(new MouseEvent('click', { bubbles: true, button: 0 })));
    expect(container.querySelector('[data-feedback="off"][aria-hidden]')).toBeNull();
    act(() => void vi.advanceTimersByTime(150));
    expect(document.querySelector('div[aria-hidden][data-feedback="off"]')).not.toBeNull();
    nav.pathname = '/cart';
    rerender(wrap({ delayMs: 100 }, <TopProgressBar />));
    act(() => void vi.advanceTimersByTime(500));
    expect(document.querySelector('div[aria-hidden][data-feedback="off"]')).toBeNull();
    a.remove();
    nav.pathname = '/shop';
  });
});
