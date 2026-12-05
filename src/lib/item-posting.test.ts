import { describe, expect, it } from 'vitest';
import { lockReason } from './item-posting';

describe('lockReason', () => {
  it('lets the group change freely while stock is not in the books yet', () => {
    expect(lockReason({ stockInBooks: false, onHand: 40, waitingChanges: 3 })).toBeNull();
  });
  it('holds the group while stock is on hand and in the books', () => {
    expect(lockReason({ stockInBooks: true, onHand: 12, waitingChanges: 0 })).toMatch(/stock on hand/);
    expect(lockReason({ stockInBooks: true, onHand: -2, waitingChanges: 0 })).toMatch(/stock on hand/);
  });
  it('holds it while changes wait to reach the books', () => {
    expect(lockReason({ stockInBooks: true, onHand: 0, waitingChanges: 2 })).toMatch(/not reached the books/);
  });
  it('lets it change once nothing is on hand and nothing waits', () => {
    expect(lockReason({ stockInBooks: true, onHand: 0, waitingChanges: 0 })).toBeNull();
  });
});
