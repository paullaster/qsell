import { describe, expect, it } from 'vitest';
import { decideVeil } from './veil';

const base = { busy: 1, since: 1000, shownAt: null, now: 1000, delayMs: 200, minVisibleMs: 400 };

describe('when the loader shows', () => {
  it('shows nothing while idle', () => {
    expect(decideVeil({ ...base, busy: 0, since: null })).toEqual({ visible: false, recheckInMs: null });
  });
  it('waits out the delay so a quick action never flashes', () => {
    expect(decideVeil({ ...base, now: 1050 })).toEqual({ visible: false, recheckInMs: 150 });
    expect(decideVeil({ ...base, now: 1200 })).toEqual({ visible: true, recheckInMs: null });
  });
  it('shows at once when the delay is zero', () => {
    expect(decideVeil({ ...base, delayMs: 0 }).visible).toBe(true);
  });
  it('stays while work runs, and stays the minimum time once work has ended', () => {
    expect(decideVeil({ ...base, shownAt: 1200, now: 5000 })).toEqual({ visible: true, recheckInMs: null });
    expect(decideVeil({ ...base, busy: 0, shownAt: 1200, now: 1300 })).toEqual({ visible: true, recheckInMs: 300 });
    expect(decideVeil({ ...base, busy: 0, shownAt: 1200, now: 1600 })).toEqual({ visible: false, recheckInMs: null });
  });
});
