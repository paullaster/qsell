import { describe, expect, it } from 'vitest';
import {
  canChangeState,
  checkLot,
  daysToExpiry,
  expiryBand,
  isExpired,
  parseDay,
  suggestExpiry,
} from './lots';

/** The reason a check refused, or an empty string when it did not. */
const whyNot = (
  r: { ok: true } | { ok: false; error: string } | { ok: true; lot: unknown },
): string => (r.ok ? '' : r.error);

describe('dates', () => {
  it('accepts only real calendar days', () => {
    expect(parseDay('2027-02-28')).not.toBeNull();
    expect(parseDay('2028-02-29')).not.toBeNull();
    expect(parseDay('2027-02-29')).toBeNull();
    expect(parseDay('2027-13-01')).toBeNull();
    expect(parseDay('12/03/2027')).toBeNull();
    expect(parseDay(20270312)).toBeNull();
  });

  it('counts whole days to expiry, across months and a leap day', () => {
    expect(daysToExpiry('2027-03-12', '2027-03-12')).toBe(0);
    expect(daysToExpiry('2027-03-12', '2027-03-02')).toBe(10);
    expect(daysToExpiry('2028-03-01', '2028-02-27')).toBe(3);
    expect(daysToExpiry('2027-03-01', '2027-03-05')).toBe(-4);
  });

  it('is expired the day after the date, not on it', () => {
    expect(isExpired('2027-03-12', '2027-03-12')).toBe(false);
    expect(isExpired('2027-03-12', '2027-03-13')).toBe(true);
    expect(isExpired(null, '2027-03-13')).toBe(false);
  });

  it('puts stock in a band: none, ok, near, expired, by the product’s own window or 30 days', () => {
    expect(expiryBand(null, '2027-01-01')).toBe('none');
    expect(expiryBand('2027-03-01', '2027-01-01')).toBe('ok');
    expect(expiryBand('2027-01-20', '2027-01-01')).toBe('near');
    expect(expiryBand('2027-01-31', '2027-01-01')).toBe('near');
    expect(expiryBand('2027-02-01', '2027-01-01')).toBe('ok');
    expect(expiryBand('2027-01-20', '2027-01-01', 10)).toBe('ok');
    expect(expiryBand('2026-12-31', '2027-01-01')).toBe('expired');
  });

  it('suggests an expiry from the day it was made', () => {
    expect(suggestExpiry('2027-01-01', 90)).toBe('2027-04-01');
    expect(suggestExpiry('2027-01-01', null)).toBeNull();
    expect(suggestExpiry('nonsense', 90)).toBeNull();
  });
});

describe('checkLot', () => {
  const dated = { tracking: 'lot_expiry' as const, shelfLifeDays: null };
  const plain = { tracking: 'lot' as const, shelfLifeDays: null };

  it('keeps a batch with its dates', () => {
    expect(
      checkLot(
        {
          code: ' K2411 ',
          manufacturedOn: '2026-11-01',
          expiresOn: '2027-03-12',
          supplierLot: ' S-9 ',
        },
        dated,
      ),
    ).toEqual({
      ok: true,
      lot: {
        code: 'K2411',
        manufacturedOn: '2026-11-01',
        expiresOn: '2027-03-12',
        supplierLot: 'S-9',
      },
    });
  });

  it('needs an expiry date for a product followed by expiry, but not for one followed only by batch', () => {
    expect(whyNot(checkLot({ code: 'A1' }, dated))).toMatch(/expiry date/i);
    expect(checkLot({ code: 'A1' }, plain)).toMatchObject({ ok: true, lot: { expiresOn: null } });
  });

  it('fills in the expiry from the shelf life when only the day it was made is given', () => {
    expect(
      checkLot(
        { code: 'A1', manufacturedOn: '2027-01-01' },
        { tracking: 'lot_expiry', shelfLifeDays: 30 },
      ),
    ).toMatchObject({ ok: true, lot: { expiresOn: '2027-01-31' } });
    expect(
      checkLot(
        { code: 'A1', manufacturedOn: '2027-01-01', expiresOn: '2027-06-01' },
        { tracking: 'lot_expiry', shelfLifeDays: 30 },
      ),
    ).toMatchObject({ lot: { expiresOn: '2027-06-01' } });
  });

  it('refuses a bad code, a bad date and an expiry before the day it was made', () => {
    expect(checkLot({ code: '' }, plain).ok).toBe(false);
    expect(checkLot({ code: '-x' }, plain).ok).toBe(false);
    expect(checkLot({ code: 'x'.repeat(41) }, plain).ok).toBe(false);
    expect(whyNot(checkLot({ code: 'A', expiresOn: '2027-02-30' }, plain))).toMatch(/not a date/i);
    expect(
      whyNot(checkLot({ code: 'A', manufacturedOn: '2027-05-01', expiresOn: '2027-04-01' }, dated)),
    ).toMatch(/before the day/i);
  });
});

describe('canChangeState', () => {
  it('lets a batch be held, released and recalled, but never made expired by hand or brought back from expired', () => {
    expect(canChangeState('ok', 'hold').ok).toBe(true);
    expect(canChangeState('hold', 'ok').ok).toBe(true);
    expect(canChangeState('ok', 'recalled').ok).toBe(true);
    expect(canChangeState('hold', 'recalled').ok).toBe(true);
    expect(canChangeState('ok', 'expired')).toMatchObject({ ok: false });
    expect(canChangeState('expired', 'ok')).toMatchObject({ ok: false });
    expect(canChangeState('ok', 'ok')).toMatchObject({ ok: false });
  });

  it('does not put a recalled batch straight back on sale', () => {
    expect(whyNot(canChangeState('recalled', 'ok'))).toMatch(/hold first/i);
    expect(canChangeState('recalled', 'hold').ok).toBe(true);
  });
});
