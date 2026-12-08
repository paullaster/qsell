import { describe, expect, it } from 'vitest';
import { lockReason } from './item-posting';

describe('lockReason', () => {
  it('lets the group change freely while stock is not in the books yet', () => {
    expect(lockReason({ stockInBooks: false, waitingChanges: 3 })).toBeNull();
  });
  it('lets it change with stock on hand, because the stock is moved between the accounts', () => {
    expect(lockReason({ stockInBooks: true, waitingChanges: 0 })).toBeNull();
  });
  it('waits while changes to the item\u2019s stock have not reached the books', () => {
    expect(lockReason({ stockInBooks: true, waitingChanges: 2 })).toMatch(/not reached the books/);
  });
});
