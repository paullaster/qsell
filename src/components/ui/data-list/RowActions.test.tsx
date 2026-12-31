// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Pencil, UserPlus, UserX } from 'lucide-react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RowActions, type RowAction } from './RowActions';

afterEach(cleanup);

const make = (spies: Record<string, () => void>): RowAction[] => [
  {
    id: 'convert',
    label: 'Make a customer',
    icon: UserPlus,
    pinned: true,
    primary: true,
    onSelect: spies.convert ?? (() => {}),
  },
  { id: 'edit', label: 'Edit', icon: Pencil, onSelect: spies.edit ?? (() => {}) },
  {
    id: 'notfit',
    label: 'Not a fit',
    icon: UserX,
    danger: true,
    onSelect: spies.notfit ?? (() => {}),
  },
];

describe('RowActions', () => {
  it('shows the main step as an icon button named after the row, and keeps the rest out of sight', () => {
    render(<RowActions subject="Naliaka fish" actions={make({})} />);
    expect(screen.getByRole('button', { name: 'Make a customer: Naliaka fish' })).toBeTruthy();
    expect(
      screen
        .getByRole('button', { name: 'More actions: Naliaka fish' })
        .getAttribute('aria-expanded'),
    ).toBe('false');
    expect(screen.queryByRole('menuitem')).toBeNull();
  });

  it('runs a pinned step on one press', () => {
    const convert = vi.fn();
    render(<RowActions subject="Naliaka fish" actions={make({ convert })} />);
    fireEvent.click(screen.getByRole('button', { name: 'Make a customer: Naliaka fish' }));
    expect(convert).toHaveBeenCalledTimes(1);
  });

  it('opens the menu with the risky step last, apart from the others, and runs a choice then closes', () => {
    const notfit = vi.fn();
    render(<RowActions subject="Naliaka fish" actions={make({ notfit })} />);
    fireEvent.click(screen.getByRole('button', { name: 'More actions: Naliaka fish' }));
    const items = screen.getAllByRole('menuitem').map((i) => i.textContent);
    expect(items).toEqual(['Edit', 'Not a fit']);
    expect(screen.getByRole('separator')).toBeTruthy();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Not a fit' }));
    expect(notfit).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('moves with the arrow keys and closes on Escape, giving focus back to the button', () => {
    render(<RowActions subject="Naliaka fish" actions={make({})} />);
    const more = screen.getByRole('button', { name: 'More actions: Naliaka fish' });
    fireEvent.click(more);
    const menu = screen.getByRole('menu');
    expect(document.activeElement?.textContent).toBe('Edit');
    fireEvent.keyDown(menu, { key: 'ArrowDown' });
    expect(document.activeElement?.textContent).toBe('Not a fit');
    fireEvent.keyDown(menu, { key: 'ArrowDown' });
    expect(document.activeElement?.textContent).toBe('Edit');
    fireEvent.keyDown(menu, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(more);
  });

  it('closes when the person presses elsewhere', () => {
    render(<RowActions subject="Naliaka fish" actions={make({})} />);
    fireEvent.click(screen.getByRole('button', { name: 'More actions: Naliaka fish' }));
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('draws no menu button when every step is pinned', () => {
    render(<RowActions subject="Naliaka fish" actions={[make({})[0]!]} />);
    expect(screen.queryByRole('button', { name: /More actions/ })).toBeNull();
  });
  it('stays open when something else scrolls or the window only changes height, and closes when the page moves under it', () => {
    render(
      <div>
        <div data-testid="elsewhere" />
        <RowActions subject="Naliaka fish" actions={make({})} />
      </div>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'More actions: Naliaka fish' }));
    expect(screen.getByRole('menu')).toBeTruthy();
    fireEvent.scroll(screen.getByTestId('elsewhere'));
    fireEvent(window, new Event('resize'));
    expect(screen.getByRole('menu')).toBeTruthy();
    fireEvent.scroll(document);
    expect(screen.queryByRole('menu')).toBeNull();
  });
});
