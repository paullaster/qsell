import { describe, expect, it } from 'vitest';
import {
  ANSWER_WINDOW_MS,
  isProgressText,
  isResult,
  mayTakeFocus,
  type Candidate,
} from './feedback-focus';

const shown: Candidate = {
  text: 'Credit sale CS-1 placed.',
  role: 'status',
  quiet: false,
  hidden: false,
  busy: false,
};

describe('isResult', () => {
  it('takes a message with words', () => expect(isResult(shown)).toBe(true));
  it.each(['', '   ', 'Placing…', 'Loading the catalogue...', 'Working out the price… '])(
    'leaves %j alone',
    (text) => expect(isResult({ ...shown, text })).toBe(false),
  );
  it('leaves quiet, hidden and busy messages alone', () => {
    expect(isResult({ ...shown, quiet: true })).toBe(false);
    expect(isResult({ ...shown, hidden: true })).toBe(false);
    expect(isResult({ ...shown, busy: true })).toBe(false);
  });
  it('reads progress by its ending, not by the word', () =>
    expect(isProgressText('The order could not be placed.')).toBe(false));
});

describe('mayTakeFocus', () => {
  const now = 100_000;
  it('lets an alert take focus unless the person is typing in a field', () => {
    expect(mayTakeFocus('alert', now, { committedAt: 0, typedAt: 0 }, false)).toBe(true);
    expect(mayTakeFocus('alert', now, { committedAt: 0, typedAt: now - 200 }, true)).toBe(false);
    expect(mayTakeFocus('alert', now, { committedAt: 0, typedAt: now - 5000 }, true)).toBe(true);
  });
  it('lets a status take focus only as the answer to what the person just did', () => {
    expect(mayTakeFocus('status', now, { committedAt: now - 2000, typedAt: 0 }, false)).toBe(true);
    expect(
      mayTakeFocus('status', now, { committedAt: now - ANSWER_WINDOW_MS - 1, typedAt: 0 }, false),
    ).toBe(false);
    expect(mayTakeFocus('status', now, { committedAt: 0, typedAt: 0 }, false)).toBe(false);
  });
  it('leaves a status that follows typing (a search result count) where it is', () => {
    expect(
      mayTakeFocus('status', now, { committedAt: now - 3000, typedAt: now - 500 }, false),
    ).toBe(false);
  });
});
