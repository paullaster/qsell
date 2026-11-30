import { describe, expect, it } from 'vitest';
import { isCustomerReturnReason, requestProblem } from './return-request';

const left = new Map([['a', 3], ['b', 1]]);

describe('a customer return request', () => {
  it('knows the reasons it offers', () => {
    expect(isCustomerReturnReason('damaged')).toBe(true);
    expect(isCustomerReturnReason('because')).toBe(false);
  });
  it('accepts what is left to return', () => {
    expect(requestProblem([{ productId: 'a', quantity: 2 }], left, 'changed_mind', '')).toBeNull();
  });
  it('asks for a reason, and for words when the reason is another one', () => {
    expect(requestProblem([{ productId: 'a', quantity: 1 }], left, undefined, '')).toBe('Say why you are sending it back.');
    expect(requestProblem([{ productId: 'a', quantity: 1 }], left, 'other', '  ')).toBe('Tell us a little about why.');
  });
  it('refuses nothing, too many, repeats and items that are not on the order', () => {
    expect(requestProblem([], left, 'damaged', '')).toBe('Choose what you want to send back.');
    expect(requestProblem([{ productId: 'a', quantity: 4 }], left, 'damaged', '')).toBe('You can send back at most 3 of an item.');
    expect(requestProblem([{ productId: 'a', quantity: 1 }, { productId: 'a', quantity: 1 }], left, 'damaged', '')).toBe('Each item can be on the request once.');
    expect(requestProblem([{ productId: 'z', quantity: 1 }], left, 'damaged', '')).toBe('One of the items is not on this order, or has already been returned.');
    expect(requestProblem([{ productId: 'a', quantity: 0 }], left, 'damaged', '')).toBe('Enter how many you are sending back.');
  });
});
