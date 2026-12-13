/**
 * Which messages on a screen are feedback a person must be taken to, and when moving them there is welcome. Pure: the browser
 * parts (listening, focusing, scrolling) are in `FeedbackFocus`.
 */

/** Selector of what counts as feedback: an alert, a status, or anything a screen marks itself. */
export const FEEDBACK_SELECTOR = '[role="alert"], [role="status"], [data-feedback]';

/** The window after a click, Enter or submit in which a result that appears is the answer to what the person just did. */
export const ANSWER_WINDOW_MS = 20_000;
/** While someone is typing, a message may be shown but focus stays where they are. */
export const TYPING_PAUSE_MS = 1_000;

/** Progress, not a result: "Placing…", "Loading the catalogue…". It is announced by the screen reader and left alone. */
export const isProgressText = (text: string): boolean => /(…|\.\.\.)\s*$/.test(text.trim());

export interface Candidate {
  text: string;
  role: string | null;
  /** The screen marked it `data-feedback="off"`, or it is a quiet count such as "Showing 20 of 300". */
  quiet: boolean;
  /** Visually hidden for screen readers only, or not drawn at all. */
  hidden: boolean;
  busy: boolean;
}

/** Whether this message is a result worth taking the person to. */
export function isResult(c: Candidate): boolean {
  return c.text.trim() !== '' && !c.quiet && !c.hidden && !c.busy && !isProgressText(c.text);
}

export interface Intent {
  /** When the person last clicked, pressed Enter or submitted. */
  committedAt: number;
  /** When the person last typed a character. */
  typedAt: number;
}

/**
 * Whether focus may move to the message. An alert always may, except under the hands of someone typing (then the screen scrolls to it
 * and the screen reader announces it). A status (a success, a note) may when it answers something the person just did.
 */
export function mayTakeFocus(
  role: string | null,
  now: number,
  intent: Intent,
  typingInField: boolean,
): boolean {
  const typing = typingInField && now - intent.typedAt < TYPING_PAUSE_MS;
  if (role === 'alert') return !typing;
  const answered =
    now - intent.committedAt < ANSWER_WINDOW_MS && intent.committedAt >= intent.typedAt;
  return answered && !typing;
}
