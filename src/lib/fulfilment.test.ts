import { describe, expect, it } from 'vitest';
import { cancelProblem, notIssuedQuantity, returnableQuantity } from './fulfilment';

describe('what can come back', () => {
  it('is only what went out and has not been credited', () => {
    expect(returnableQuantity({ productId: 'a', sold: 10, issued: 6, credited: 0 })).toBe(6);
    expect(returnableQuantity({ productId: 'a', sold: 10, issued: 6, credited: 4 })).toBe(2);
    expect(returnableQuantity({ productId: 'a', sold: 10, issued: 10, credited: 10 })).toBe(0);
  });

  it('is nothing for goods that never left', () => {
    expect(returnableQuantity({ productId: 'a', sold: 10, issued: 0, credited: 0 })).toBe(0);
  });

  it('never exceeds what is still on the invoice', () => {
    expect(returnableQuantity({ productId: 'a', sold: 5, issued: 8, credited: 2 })).toBe(3);
  });

  it('keeps decimals exact', () => {
    expect(returnableQuantity({ productId: 'a', sold: 2.5, issued: 2.5, credited: 0.1 })).toBe(2.4);
  });
});

describe('what has not gone out yet', () => {
  it('is what is neither issued nor credited', () => {
    expect(notIssuedQuantity({ sold: 10, issued: 0, credited: 0 })).toBe(10);
    expect(notIssuedQuantity({ sold: 10, issued: 4, credited: 0 })).toBe(6);
    expect(notIssuedQuantity({ sold: 10, issued: 0, credited: 10 })).toBe(0);
  });
});

describe('cancelling an invoiced order', () => {
  it('is allowed when nothing has left', () => {
    expect(cancelProblem([{ issued: 0 }, { issued: 0 }])).toBeNull();
  });

  it('is refused when any line has gone out, and says what to do', () => {
    expect(cancelProblem([{ issued: 0 }, { issued: 1 }])).toMatch(/Return goods/);
  });
});
