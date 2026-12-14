// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Timeline } from './Timeline';

afterEach(cleanup);

const items = [
  {
    id: '1',
    at: '2026-12-14T02:22:00Z',
    when: '14 Dec 2026, 02:22',
    title: 'Your application was not accepted',
    tone: 'bad' as const,
    detail: 'The business failed our verification checks',
    quote: 'The tax number does not match.',
  },
  {
    id: '2',
    at: '2026-12-14T03:16:00Z',
    when: '14 Dec 2026, 03:16',
    title: 'You asked for a second look',
    tone: 'info' as const,
    links: [{ href: '/api/vendor/files/f1', label: 'certificate.pdf' }],
  },
  {
    id: '3',
    at: '2026-12-14T03:20:00Z',
    when: '14 Dec 2026, 03:20',
    title: 'Your application was not accepted',
    tone: 'bad' as const,
    detail: 'Still the wrong number.',
  },
];

describe('Timeline', () => {
  it('shows the newest first, so a second refusal never hides the first', () => {
    render(<Timeline label="History" items={items} />);
    const rows = Array.from(screen.getByRole('list', { name: 'History' }).children);
    expect(rows).toHaveLength(3);
    expect(rows[0]?.textContent).toContain('Still the wrong number.');
    expect(rows[2]?.textContent).toContain('The tax number does not match.');
  });

  it('turns the order round when the person asks, and back again', () => {
    render(<Timeline label="History" items={items} />);
    fireEvent.click(screen.getByRole('button', { name: /Show oldest first/ }));
    expect(
      Array.from(screen.getByRole('list', { name: 'History' }).children)[0]?.textContent,
    ).toContain('The tax number does not match.');
    fireEvent.click(screen.getByRole('button', { name: /Show newest first/ }));
    expect(
      Array.from(screen.getByRole('list', { name: 'History' }).children)[0]?.textContent,
    ).toContain('Still the wrong number.');
  });

  it('offers no order control for a single item', () => {
    render(<Timeline label="History" items={items.slice(0, 1)} />);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('links files, and leaves out what an item does not have', () => {
    const { container } = render(<Timeline label="History" items={items} />);
    expect(screen.getByRole('link', { name: 'certificate.pdf' }).getAttribute('href')).toBe(
      '/api/vendor/files/f1',
    );
    expect(container.textContent).not.toContain('null');
    expect(container.querySelectorAll('blockquote')).toHaveLength(1);
  });
});
