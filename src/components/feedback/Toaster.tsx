'use client';

import { AnimatePresence, motion, usePresence, useReducedMotion } from 'motion/react';
import { X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { FeedbackPosition, FeedbackSettings } from '@/config/company-ui/feedback';
import { durationFor, KIND_LABEL, visibleToasts, type FeedbackAction, type FeedbackItem } from '@/lib/feedback/model';
import { ActionButtons } from './ActionButtons';
import { CopyReference } from './CopyReference';
import { KIND_STYLE } from './kind-style';

const PLACE: Record<FeedbackPosition, string> = {
  'bottom-right': 'bottom-3 right-3 items-end sm:bottom-5 sm:right-5',
  'bottom-left': 'bottom-3 left-3 items-start sm:bottom-5 sm:left-5',
  'bottom-center': 'bottom-3 left-1/2 -translate-x-1/2 items-center sm:bottom-5',
  'top-right': 'top-3 right-3 items-end sm:top-5 sm:right-5',
  'top-left': 'top-3 left-3 items-start sm:top-5 sm:left-5',
  'top-center': 'top-3 left-1/2 -translate-x-1/2 items-center sm:top-5',
};

interface ToastProps {
  item: FeedbackItem;
  settings: FeedbackSettings;
  onClose: (id: string) => void;
  onExpire: (id: string) => void;
  onChoose: (item: FeedbackItem, action: FeedbackAction) => void | Promise<void>;
}

function Toast({ item, settings, onClose, onExpire, onChoose }: ToastProps) {
  const { Icon, card, icon, label } = KIND_STYLE[item.kind];
  const reduce = useReducedMotion() === true;
  // The card itself lets clicks through, so a message never sits over the button a person is about to press; only its own buttons answer the pointer.
  // A message on its way out is no longer announced and is not part of the page for assistive technology.
  const [present] = usePresence();
  const liveRole = item.kind === 'warning' || item.kind === 'error' ? 'alert' : 'status';
  const total = durationFor(item, settings);
  const [paused, setPaused] = useState(false);
  const remaining = useRef(total);
  const seen = useRef(item.revision);
  const compact = settings.density === 'compact';

  // The time starts again when the same message arrives again, stops while a person is reading it, and carries on afterwards.
  useEffect(() => {
    if (seen.current !== item.revision) {
      seen.current = item.revision;
      remaining.current = total;
    }
    if (total === 0 || paused) return;
    const started = Date.now();
    const timer = setTimeout(() => onExpire(item.id), remaining.current);
    return () => {
      remaining.current -= Date.now() - started;
      clearTimeout(timer);
    };
  }, [item.id, item.revision, total, paused, onExpire]);

  return (
    <motion.div
      layout={!reduce}
      initial={reduce ? false : { opacity: 0, y: 12, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.96 }}
      transition={{ duration: reduce ? 0 : 0.2 }}
      role={present ? liveRole : undefined}
      aria-hidden={present ? undefined : true}
      inert={present ? undefined : true}
      data-kind={item.kind}
      data-testid={item.testId}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      className={`pointer-events-none w-full max-w-md rounded-xl border shadow-xl ${compact ? 'p-3' : 'p-4'} ${card}`}
    >
      <div className="flex items-start gap-3">
        <Icon className={`mt-0.5 h-5 w-5 shrink-0 ${icon}`} aria-hidden />
        <div className="min-w-0 flex-1">
          <p className={`text-xs font-semibold uppercase tracking-wide ${label}`}>
            {KIND_LABEL[item.kind]}
            {item.count > 1 ? <span className="ml-2 rounded-full bg-black/10 px-1.5 py-0.5 text-[11px] normal-case dark:bg-white/15">{String(item.count)} times</span> : null}
          </p>
          <p className="mt-0.5 text-sm font-semibold">{item.title}</p>
          {item.message === undefined ? null : <p className="mt-0.5 text-sm leading-relaxed opacity-90">{item.message}</p>}
          {item.reference === undefined ? null : (
            <span className="pointer-events-auto inline-block">
              <CopyReference reference={item.reference} />
            </span>
          )}
          <ActionButtons item={item} onChoose={onChoose} />
        </div>
        <button
          type="button"
          aria-label="Hide this message"
          onClick={() => onClose(item.id)}
          className="pointer-events-auto -mr-1 -mt-1 inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg opacity-70 hover:bg-black/5 hover:opacity-100 focus-visible:outline-2 focus-visible:outline-indigo-500 dark:hover:bg-white/10"
        >
          <X className="h-4 w-4" aria-hidden />
        </button>
      </div>
    </motion.div>
  );
}

/** The one live region for messages. Messages are announced here without moving the person's focus. */
export function Toaster({ toasts, settings, onClose, onExpire, onChoose }: { toasts: FeedbackItem[]; settings: FeedbackSettings; onClose: (id: string) => void; onExpire: (id: string) => void; onChoose: ToastProps['onChoose'] }) {
  const shown = visibleToasts({ toasts, dialogs: [], history: [] }, settings);
  return (
    <div
      aria-label="Notifications"
      role="region"
      data-feedback="off"
      className={`pointer-events-none fixed z-[80] flex w-[calc(100%-1.5rem)] max-w-md flex-col gap-2 sm:w-full ${PLACE[settings.position]} ${settings.position.startsWith('top') ? 'flex-col' : 'flex-col-reverse'}`}
    >
      <AnimatePresence initial={false}>
        {[...shown].reverse().map((item) => (
          <Toast key={item.id} item={item} settings={settings} onClose={onClose} onExpire={onExpire} onChoose={onChoose} />
        ))}
      </AnimatePresence>
    </div>
  );
}
