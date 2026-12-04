import { describe, expect, it } from 'vitest';
import { checkAssignment } from './bins-assignments';

const ok = (input: Parameters<typeof checkAssignment>[0]) => {
  const r = checkAssignment(input);
  if (!r.ok) throw new Error(r.error);
  return r.assignment;
};
const refused = (input: Parameters<typeof checkAssignment>[0]) => {
  const r = checkAssignment(input);
  if (r.ok) throw new Error('expected a refusal');
  return r.error;
};

describe('checkAssignment', () => {
  it('keeps a pick face with its refill levels, fixed by default', () => {
    expect(ok({ role: 'pick_face', minQuantity: '12', maxQuantity: 48 })).toEqual({
      role: 'pick_face',
      minQuantity: 12,
      maxQuantity: 48,
      fixed: true,
    });
    expect(
      ok({ role: 'pick_face', minQuantity: 0, maxQuantity: '10.5', fixed: false }),
    ).toMatchObject({ minQuantity: 0, maxQuantity: 10.5, fixed: false });
  });

  it('keeps a default or preferred bin with no levels and never fixed', () => {
    expect(ok({ role: 'default' })).toEqual({
      role: 'default',
      minQuantity: null,
      maxQuantity: null,
      fixed: false,
    });
    expect(ok({ role: 'preferred', fixed: true })).toMatchObject({ fixed: false });
  });

  it('refuses a pick face without both levels, and levels on the other two', () => {
    expect(refused({ role: 'pick_face', maxQuantity: 10 })).toMatch(/needs a minimum/i);
    expect(refused({ role: 'pick_face', minQuantity: 2 })).toMatch(/needs a minimum/i);
    expect(refused({ role: 'default', maxQuantity: 10 })).toMatch(/default bin has no minimum/i);
  });

  it('refuses a minimum above the maximum, nonsense numbers, a zero maximum and an unknown role', () => {
    expect(refused({ role: 'pick_face', minQuantity: 20, maxQuantity: 10 })).toMatch(
      /cannot be more/i,
    );
    expect(refused({ role: 'pick_face', minQuantity: -1, maxQuantity: 10 })).toMatch(
      /zero or more/i,
    );
    expect(refused({ role: 'pick_face', minQuantity: 'lots', maxQuantity: 10 })).toMatch(
      /zero or more/i,
    );
    expect(refused({ role: 'pick_face', minQuantity: 0, maxQuantity: 0 })).toMatch(/above zero/i);
    expect(refused({ role: 'shelf' })).toMatch(/what the bin is for/i);
    expect(refused({ role: 'pick_face', minQuantity: 1, maxQuantity: 2, fixed: 'yes' })).toMatch(
      /stays assigned/i,
    );
  });
});
