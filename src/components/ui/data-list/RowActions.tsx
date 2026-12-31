'use client';

import { MoreVertical, type LucideIcon } from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useDismiss } from '../useDismiss';

export interface RowAction {
  id: string;
  label: string;
  icon: LucideIcon;
  onSelect: () => void;
  /** Shown as an icon button with its name on hover and focus. Others go in the menu. */
  pinned?: boolean;
  /** The step the row is for: drawn in the brand colour. */
  primary?: boolean;
  /** Something the person may regret: drawn in red and kept apart in the menu. */
  danger?: boolean;
}

const MENU_WIDTH = 224;
const GAP = 6;

const iconButton =
  'group relative inline-flex size-10 cursor-pointer items-center justify-center rounded-lg border border-line-strong bg-surface-sunken text-fg hover:bg-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500';
const primaryButton =
  'group relative inline-flex size-10 cursor-pointer items-center justify-center rounded-lg bg-indigo-600 text-white hover:bg-indigo-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500';
const tip =
  'pointer-events-none absolute bottom-full left-1/2 z-30 mb-1.5 -translate-x-1/2 rounded-md bg-fg-strong px-2 py-1 text-xs font-semibold whitespace-nowrap text-surface opacity-0 shadow-lg transition-opacity delay-100 group-hover:opacity-100 group-focus-visible:opacity-100';

/**
 * What a person can do to one row. The one or two steps people take most are icon buttons that say their name
 * on hover and focus; everything else sits behind a three-dot menu that opens beside the button and is never
 * cut off by the table. `subject` names the row for people using a screen reader ("Actions for Naliaka fish").
 */
export function RowActions({
  subject,
  actions,
}: {
  subject: string;
  actions: readonly RowAction[];
}) {
  const pinned = actions.filter((a) => a.pinned === true);
  const menu = actions.filter((a) => a.pinned !== true);
  return (
    <span className="flex items-center gap-1.5">
      {pinned.map((a) => (
        <button
          key={a.id}
          type="button"
          aria-label={`${a.label}: ${subject}`}
          className={a.primary === true ? primaryButton : iconButton}
          onClick={a.onSelect}
        >
          <a.icon className="size-[18px]" aria-hidden />
          <span role="presentation" aria-hidden className={tip}>
            {a.label}
          </span>
        </button>
      ))}
      {menu.length > 0 ? <ActionMenu subject={subject} actions={menu} /> : null}
    </span>
  );
}

function ActionMenu({ subject, actions }: { subject: string; actions: readonly RowAction[] }) {
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState<{ top: number; left: number } | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const id = useId();
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, panel, close);

  const place = useCallback(() => {
    const button = trigger.current;
    if (button === null) return;
    const box = button.getBoundingClientRect();
    const height = panel.current?.offsetHeight ?? actions.length * 44 + 12;
    const below = box.bottom + GAP + height <= window.innerHeight;
    setAt({
      top: below ? box.bottom + GAP : Math.max(GAP, box.top - GAP - height),
      left: Math.max(GAP, Math.min(box.right - MENU_WIDTH, window.innerWidth - MENU_WIDTH - GAP)),
    });
  }, [actions.length]);

  useEffect(() => {
    if (!open) return;
    place();
    // A moving page would leave the menu behind, so it closes instead of chasing the button. Only a scroll that carries the button
    // counts: a message sliding in elsewhere, or the menu itself, must not shut it. A phone also resizes when its address bar slides,
    // so only a change of width counts.
    const onScroll = (event: Event) => {
      const target = event.target;
      if (target === document || (target instanceof Node && target.contains(trigger.current))) close();
    };
    const width = window.innerWidth;
    const onResize = () => {
      if (window.innerWidth !== width) close();
    };
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize);
    panel.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    return () => {
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
    };
  }, [open, place, close]);

  const choose = (action: RowAction) => {
    setOpen(false);
    trigger.current?.focus();
    action.onSelect();
  };

  const onKey = (event: React.KeyboardEvent) => {
    const items = Array.from(
      panel.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [],
    );
    const index = items.indexOf(document.activeElement as HTMLElement);
    const go = (to: number) => {
      event.preventDefault();
      items[(to + items.length) % items.length]?.focus();
    };
    if (event.key === 'ArrowDown') go(index + 1);
    else if (event.key === 'ArrowUp') go(index - 1);
    else if (event.key === 'Home') go(0);
    else if (event.key === 'End') go(items.length - 1);
    else if (event.key === 'Escape') {
      event.preventDefault();
      setOpen(false);
      trigger.current?.focus();
    } else if (event.key === 'Tab') setOpen(false);
  };

  const safe = actions.filter((a) => a.danger !== true);
  const risky = actions.filter((a) => a.danger === true);

  return (
    <>
      <button
        ref={trigger}
        type="button"
        aria-label={`More actions: ${subject}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        className={iconButton}
        onClick={() => setOpen((v) => !v)}
      >
        <MoreVertical className="size-[18px]" aria-hidden />
        <span role="presentation" aria-hidden className={tip}>
          More
        </span>
      </button>
      {open
        ? createPortal(
            <div
              ref={panel}
              id={id}
              role="menu"
              aria-label={`Actions for ${subject}`}
              onKeyDown={onKey}
              style={{
                top: at?.top ?? 0,
                left: at?.left ?? 0,
                width: MENU_WIDTH,
                visibility: at === null ? 'hidden' : 'visible',
              }}
              className="fixed z-50 rounded-xl border border-line bg-surface-raised p-1.5 shadow-2xl"
            >
              {safe.map((a) => (
                <MenuItem key={a.id} action={a} onChoose={choose} />
              ))}
              {risky.length > 0 && safe.length > 0 ? (
                <div role="separator" className="my-1 border-t border-line" />
              ) : null}
              {risky.map((a) => (
                <MenuItem key={a.id} action={a} onChoose={choose} />
              ))}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}

function MenuItem({ action, onChoose }: { action: RowAction; onChoose: (a: RowAction) => void }) {
  const tone =
    action.danger === true
      ? 'text-red-700 hover:bg-red-500/10 focus:bg-red-500/10'
      : 'text-fg-strong hover:bg-hover focus:bg-hover';
  return (
    <button
      type="button"
      role="menuitem"
      tabIndex={-1}
      className={`flex min-h-10 w-full cursor-pointer items-center gap-3 rounded-lg px-3 text-left text-sm font-medium focus:outline-none ${tone}`}
      onClick={() => onChoose(action)}
    >
      <action.icon className="size-4 shrink-0" aria-hidden />
      {action.label}
    </button>
  );
}
