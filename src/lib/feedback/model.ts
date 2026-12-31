import type { FeedbackKind, FeedbackSettings } from '@/config/company-ui/feedback';

/** A button on a message: what the person can do about it. */
export interface FeedbackAction {
  label: string;
  /** Runs when chosen. Leave out for a link. */
  onSelect?: () => void | Promise<void>;
  href?: string;
  tone?: 'primary' | 'danger' | 'neutral';
  /** Whether choosing it also closes the message. Default: yes. */
  keepOpen?: boolean;
}

/** What a screen gives when it has something to tell. */
export interface FeedbackInput {
  kind: FeedbackKind;
  title: string;
  message?: string;
  actions?: FeedbackAction[];
  /** A short code the person can copy and quote to support. */
  reference?: string;
  /** Messages with the same group are one message with a count. */
  group?: string;
  /** Overrides the company's time for this kind; 0 stays until closed. */
  durationMs?: number;
  /** Opens as a dialog that holds the screen. A fatal failure always does. */
  modal?: boolean;
  /** Runs when the message goes without one of its buttons being chosen (closed, expired or Escape). */
  onDismiss?: () => void;
  /** Lets a browser test find this message by name. */
  testId?: string;
}

export interface FeedbackItem extends FeedbackInput {
  id: string;
  at: number;
  /** How many times this same message arrived while it was on screen. */
  count: number;
  /** Raised each time the message arrives again, so its timer starts over. */
  revision: number;
}

export type FeedbackOutcome = 'closed' | 'expired' | 'acted' | 'answered';

export interface FeedbackRecord {
  id: string;
  kind: FeedbackKind;
  title: string;
  message?: string;
  reference?: string;
  at: number;
  count: number;
  outcome: FeedbackOutcome;
}

export interface FeedbackState {
  /** Toasts, oldest first. */
  toasts: FeedbackItem[];
  /** Dialogs waiting or open, the first is the one shown. */
  dialogs: FeedbackItem[];
  /** Messages that have gone, newest first. */
  history: FeedbackRecord[];
}

export const EMPTY_FEEDBACK: FeedbackState = { toasts: [], dialogs: [], history: [] };

export type FeedbackEvent =
  | { type: 'add'; id: string; input: FeedbackInput; now: number; settings: FeedbackSettings }
  | { type: 'remove'; id: string; outcome: FeedbackOutcome; now: number; settings: FeedbackSettings }
  | { type: 'clear-history' };

/** A fatal failure and anything marked modal is a dialog; everything else is a toast. */
export const isDialog = (input: Pick<FeedbackInput, 'kind' | 'modal'>): boolean => input.kind === 'fatal' || input.modal === true;

export const sameMessage = (a: FeedbackInput, b: FeedbackInput): boolean =>
  a.group !== undefined || b.group !== undefined
    ? a.group === b.group
    : a.kind === b.kind && a.title === b.title && (a.message ?? '') === (b.message ?? '');

/**
 * How long a toast stays, in milliseconds; 0 means until the person closes it. The company's time for the kind is used unless the
 * call asks otherwise, and a message with buttons is given time to be used: an error never times out unless the company says so.
 */
export function durationFor(item: FeedbackInput, settings: FeedbackSettings): number {
  if (item.kind === 'fatal') return 0;
  const base = item.durationMs ?? settings.durationMs[item.kind];
  if (base === 0) return 0;
  const hasActions = (item.actions?.length ?? 0) > 0;
  return hasActions && item.durationMs === undefined ? Math.max(base, 10_000) : base;
}

function toRecord(item: FeedbackItem, outcome: FeedbackOutcome, now: number): FeedbackRecord {
  return {
    id: item.id,
    kind: item.kind,
    title: item.title,
    ...(item.message === undefined ? {} : { message: item.message }),
    ...(item.reference === undefined ? {} : { reference: item.reference }),
    at: now,
    count: item.count,
    outcome,
  };
}

export function reduceFeedback(state: FeedbackState, event: FeedbackEvent): FeedbackState {
  if (event.type === 'clear-history') return { ...state, history: [] };

  if (event.type === 'add') {
    const dialog = isDialog(event.input);
    const list = dialog ? state.dialogs : state.toasts;
    const existing = list.find((item) => sameMessage(item, event.input));
    if (existing !== undefined) {
      const bumped: FeedbackItem = { ...existing, ...event.input, id: existing.id, at: event.now, count: existing.count + 1, revision: existing.revision + 1 };
      const next = list.map((item) => (item.id === existing.id ? bumped : item));
      return dialog ? { ...state, dialogs: next } : { ...state, toasts: next };
    }
    const item: FeedbackItem = { ...event.input, id: event.id, at: event.now, count: 1, revision: 0 };
    return dialog ? { ...state, dialogs: [...state.dialogs, item] } : { ...state, toasts: [...state.toasts, item] };
  }

  const gone = state.toasts.find((i) => i.id === event.id) ?? state.dialogs.find((i) => i.id === event.id);
  if (gone === undefined) return state;
  return {
    ...state,
    toasts: state.toasts.filter((i) => i.id !== event.id),
    dialogs: state.dialogs.filter((i) => i.id !== event.id),
    history: [toRecord(gone, event.outcome, event.now), ...state.history].slice(0, event.settings.historySize),
  };
}

/** The toasts on screen now: the newest few. The rest wait, and their time does not run until they are shown. */
export function visibleToasts(state: FeedbackState, settings: FeedbackSettings): FeedbackItem[] {
  return state.toasts.slice(-settings.maxVisible);
}

/** Errors, warnings and fatal failures are announced at once; success and information wait their turn. */
export const isUrgent = (kind: FeedbackKind): boolean => kind === 'warning' || kind === 'error' || kind === 'fatal';

/** Words for the kinds, so a message is told apart by more than its colour. */
export const KIND_LABEL: Record<FeedbackKind, string> = {
  success: 'Done',
  info: 'Information',
  warning: 'Warning',
  error: 'Error',
  fatal: 'Could not complete',
};
