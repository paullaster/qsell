'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from 'react';
import { useCompanyUiConfig } from '@/components/company/CompanyUiConfigProvider';
import type { FeedbackKind } from '@/config/company-ui/feedback';
import {
  EMPTY_FEEDBACK,
  isUrgent,
  reduceFeedback,
  type FeedbackAction,
  type FeedbackInput,
  type FeedbackItem,
  type FeedbackOutcome,
  type FeedbackRecord,
} from '@/lib/feedback/model';
import { FeedbackDialog } from './FeedbackDialog';
import { FeedbackHistory } from './FeedbackHistory';
import { Toaster } from './Toaster';

type Extras = Omit<FeedbackInput, 'kind' | 'title' | 'message'>;

export interface ConfirmOptions {
  title: string;
  message?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  /** The step cannot be taken back: the confirm button is drawn as a warning. */
  danger?: boolean;
}

/** What a screen uses to tell a person something. One message is one call; the system decides how it is shown. */
export interface FeedbackApi {
  notify: (input: FeedbackInput) => void;
  success: (title: string, message?: string, extras?: Extras) => void;
  info: (title: string, message?: string, extras?: Extras) => void;
  warning: (title: string, message?: string, extras?: Extras) => void;
  error: (title: string, message?: string, extras?: Extras) => void;
  fatal: (title: string, message?: string, extras?: Extras) => void;
  /** Asks in a dialog and answers true only when the person chooses to go on. Closing the dialog is a no. */
  confirm: (options: ConfirmOptions) => Promise<boolean>;
  dismiss: (id: string) => void;
  history: FeedbackRecord[];
  openHistory: () => void;
}

const FeedbackContext = createContext<FeedbackApi | null>(null);

export function useFeedback(): FeedbackApi {
  const api = useContext(FeedbackContext);
  if (api === null) throw new Error('useFeedback must be used inside <FeedbackProvider>.');
  return api;
}

/** A short tone for an urgent message, only when the company has switched sound on. */
function beep(): void {
  try {
    const Audio = window.AudioContext;
    const context = new Audio();
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.frequency.value = 660;
    gain.gain.value = 0.04;
    oscillator.connect(gain);
    gain.connect(context.destination);
    oscillator.start();
    oscillator.stop(context.currentTime + 0.12);
    oscillator.onended = () => void context.close();
  } catch {
    // No sound is not worth a second message.
  }
}

/** Mounted once, at the root: the one place messages are shown, announced and remembered. */
export function FeedbackProvider({ children }: { children: ReactNode }) {
  const settings = useCompanyUiConfig().feedback;
  const [state, dispatch] = useReducer(reduceFeedback, EMPTY_FEEDBACK);
  const [historyOpen, setHistoryOpen] = useState(false);
  const counter = useRef(0);
  const stateRef = useRef(state);
  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  const notify = useCallback(
    (input: FeedbackInput) => {
      counter.current += 1;
      dispatch({ type: 'add', id: `feedback-${String(counter.current)}`, input, now: Date.now(), settings });
      if (isUrgent(input.kind)) {
        if (settings.vibrate && typeof navigator.vibrate === 'function') navigator.vibrate(120);
        if (settings.sound) beep();
      }
    },
    [settings],
  );

  const remove = useCallback(
    (id: string, outcome: FeedbackOutcome) => {
      const item = stateRef.current.toasts.find((i) => i.id === id) ?? stateRef.current.dialogs.find((i) => i.id === id);
      if (item === undefined) return;
      if (outcome === 'closed' || outcome === 'expired') item.onDismiss?.();
      dispatch({ type: 'remove', id, outcome, now: Date.now(), settings });
    },
    [settings],
  );

  const choose = useCallback(
    async (item: FeedbackItem, action: FeedbackAction) => {
      if (action.keepOpen !== true) remove(item.id, 'acted');
      await action.onSelect?.();
    },
    [remove],
  );

  const api = useMemo<FeedbackApi>(() => {
    const kind = (k: FeedbackKind) => (title: string, message?: string, extras?: Extras) => notify({ ...extras, kind: k, title, ...(message === undefined ? {} : { message }) });
    return {
      notify,
      success: kind('success'),
      info: kind('info'),
      warning: kind('warning'),
      error: kind('error'),
      fatal: kind('fatal'),
      confirm: (options) =>
        new Promise<boolean>((resolve) => {
          counter.current += 1;
          notify({
            kind: 'warning',
            modal: true,
            title: options.title,
            ...(options.message === undefined ? {} : { message: options.message }),
            group: `confirm-${String(counter.current)}`,
            actions: [
              { label: options.cancelLabel ?? 'Cancel', tone: 'neutral', onSelect: () => resolve(false) },
              { label: options.confirmLabel ?? 'Continue', tone: options.danger === true ? 'danger' : 'primary', onSelect: () => resolve(true) },
            ],
            onDismiss: () => resolve(false),
          });
        }),
      dismiss: (id) => remove(id, 'closed'),
      history: state.history,
      openHistory: () => setHistoryOpen(true),
    };
  }, [notify, remove, state.history]);

  const dialog = state.dialogs.at(0);
  return (
    <FeedbackContext.Provider value={api}>
      {children}
      <Toaster toasts={state.toasts} settings={settings} onClose={(id) => remove(id, 'closed')} onExpire={(id) => remove(id, 'expired')} onChoose={choose} />
      {dialog === undefined ? null : <FeedbackDialog key={dialog.id} item={dialog} onClose={() => remove(dialog.id, 'closed')} onChoose={choose} />}
      {historyOpen ? <FeedbackHistory records={state.history} onClose={() => setHistoryOpen(false)} onClear={() => dispatch({ type: 'clear-history' })} /> : null}
    </FeedbackContext.Provider>
  );
}
