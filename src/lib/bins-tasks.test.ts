import { describe, expect, it } from 'vitest';
import { canCancel, isTaskKind, listOutcome, nextStateAfterAssign } from './bins-tasks';

describe('what state a list is in', () => {
  const none = { open: 0, done: 0, short: 0, skipped: 0, cancelled: 0 };
  it('is not finished while a job is open', () => expect(listOutcome({ ...none, open: 1, done: 5 })).toBeNull());
  it('is done when every job was done', () => expect(listOutcome({ ...none, done: 3 })).toBe('done'));
  it('is done in part when any job was short or set aside', () => {
    expect(listOutcome({ ...none, done: 2, short: 1 })).toBe('partly_done');
    expect(listOutcome({ ...none, done: 2, skipped: 1 })).toBe('partly_done');
  });
  it('is cancelled when nothing was ever done', () => expect(listOutcome({ ...none, cancelled: 2 })).toBe('cancelled'));
});

describe('giving a list out', () => {
  it('moves a waiting list to given out and back', () => {
    expect(nextStateAfterAssign('open', true)).toBe('assigned');
    expect(nextStateAfterAssign('assigned', false)).toBe('open');
  });
  it('leaves a list that is being done as it is', () => expect(nextStateAfterAssign('in_progress', false)).toBe('in_progress'));
  it('lets only an unfinished list be cancelled', () => {
    expect(canCancel('assigned')).toBe(true);
    expect(canCancel('done')).toBe(false);
    expect(canCancel('cancelled')).toBe(false);
  });
  it('knows the kinds', () => {
    expect(isTaskKind('pick')).toBe(true);
    expect(isTaskKind('sort')).toBe(false);
  });
});
