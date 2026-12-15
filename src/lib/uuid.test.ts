import { describe, expect, it } from 'vitest';
import { isUuid, uuidsOf } from './uuid';

const ID = '3f2a6d0e-1b2c-4d5e-8f90-a1b2c3d4e5f6';

describe('isUuid', () => {
  it('accepts an id in the database\'s form, in either case', () => {
    expect(isUuid(ID)).toBe(true);
    expect(isUuid(ID.toUpperCase())).toBe(true);
  });
  it('refuses a word, an empty value, a near miss and anything that is not text', () => {
    for (const v of ['system', 'e2e-fixture', '', ID.slice(1), `${ID}0`, `x${ID}`, null, undefined, 7, {}]) expect(isUuid(v)).toBe(false);
  });
});

describe('uuidsOf', () => {
  it('keeps the real ids once each and leaves out the words a step names itself by', () => {
    expect(uuidsOf([ID, 'e2e-fixture', ID, null, undefined, '', 'system'])).toEqual([ID]);
    expect(uuidsOf([])).toEqual([]);
  });
});
