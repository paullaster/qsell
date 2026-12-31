// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RouteError } from './RouteError';

vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));
vi.mock('@/components/StaleBuildReload', () => ({ useStaleBuildReload: (e: Error) => e.message.includes('Failed to find Server Action') }));

afterEach(cleanup);

describe('the route error screen', () => {
  it('says what happened in plain words, never the raw message, with a reference and a way to retry', () => {
    const reset = vi.fn();
    render(<RouteError error={Object.assign(new Error('relation "orders" does not exist'), { digest: 'abc123' })} reset={reset} scope="console" />);
    expect(screen.getByRole('heading', { name: 'This screen could not be shown' })).toBeTruthy();
    expect(screen.queryByText(/relation/)).toBeNull();
    expect(screen.getByText('Reference abc123')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(reset).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('link', { name: 'Back to the dashboard' })).toHaveAttribute('href', '/admin');
  });
  it('asks for a reload when the site was updated under the person', () => {
    render(<RouteError error={new Error('Failed to find Server Action')} reset={vi.fn()} scope="shop" />);
    expect(screen.getByRole('heading', { name: 'The site was updated' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Reload' })).toBeTruthy();
  });
});
