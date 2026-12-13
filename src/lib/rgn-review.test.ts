import { describe, expect, it } from 'vitest';
import { blockedBy, daysBetween, needsApproval, reviewDelivery, reviewLine, type ReviewLine } from './rgn-review';

const line = (over: Partial<ReviewLine> = {}): ReviewLine => ({ description: 'Lager 500ml', unit: 'bottle', ordered: 100, received: 0, cancelled: 0, delivered: 100, rejected: 0, held: 0, refusedGoes: 'go back to the vendor', tolerancePercent: 5, overAction: 'refuse', expiresOn: null, minShelfLifeDays: 0, today: '2026-12-08', ...over });

describe('reviewing a delivery line', () => {
  it('has nothing to say about an exact delivery', () => {
    expect(reviewLine(line())).toEqual([]);
  });
  it('notes a short delivery and what is still to come', () => {
    expect(reviewLine(line({ delivered: 60 }))[0]).toMatchObject({ kind: 'under', level: 'note' });
    expect(reviewLine(line({ delivered: 60 }))[0]?.text).toContain('40 bottle still to come');
  });
  it('accepts more than ordered within the tolerance, with a note', () => {
    expect(reviewLine(line({ delivered: 104 }))[0]).toMatchObject({ kind: 'over', level: 'note' });
  });
  it('refuses more than the tolerance allows, or asks for a second person, by the company’s choice', () => {
    expect(reviewLine(line({ delivered: 110 }))[0]).toMatchObject({ kind: 'over', level: 'blocked' });
    expect(reviewLine(line({ delivered: 110, overAction: 'approval' }))[0]).toMatchObject({ kind: 'over', level: 'approval' });
  });
  it('counts only what is accepted against the order, not what is refused', () => {
    expect(reviewLine(line({ delivered: 110, rejected: 10 })).map((f) => f.kind)).toEqual(['refused']);
  });
  it('says what happens to refused goods and to goods held', () => {
    const f = reviewLine(line({ delivered: 100, rejected: 4, held: 6 }));
    expect(f.map((x) => x.kind)).toEqual(['under', 'refused', 'held']);
    expect(f[1]?.text).toContain('they go back to the vendor');
  });
  it('blocks goods already past expiry and asks for a second person when the life left is short', () => {
    expect(reviewLine(line({ expiresOn: '2026-12-01' }))[0]).toMatchObject({ kind: 'short_life', level: 'blocked' });
    expect(reviewLine(line({ expiresOn: '2027-01-10', minShelfLifeDays: 60 }))[0]).toMatchObject({ kind: 'short_life', level: 'approval' });
    expect(reviewLine(line({ expiresOn: '2027-06-10', minShelfLifeDays: 60 }))).toEqual([]);
    expect(reviewLine(line({ expiresOn: '2027-01-10', minShelfLifeDays: 0 }))).toEqual([]);
  });
  it('does not check the life of goods that were all refused', () => {
    expect(reviewLine(line({ expiresOn: '2026-12-01', rejected: 100 })).map((f) => f.kind)).toEqual(['under', 'refused']);
  });
});

describe('when a note waits for a second person', () => {
  it('waits for a finding that asks for one, or for a value over the limit', () => {
    const f = reviewLine(line({ delivered: 110, overAction: 'approval' }));
    expect(needsApproval(f, 100, 0)).toMatchObject({ needed: true });
    expect(needsApproval([], 5000, 1000)).toMatchObject({ needed: true });
    expect(needsApproval([], 5000, 0)).toEqual({ needed: false, reasons: [] });
    expect(needsApproval([], 500, 1000).needed).toBe(false);
  });
  it('names the first thing that blocks a note', () => {
    expect(blockedBy(reviewLine(line({ delivered: 110 })))).toContain('more than the order allows');
    expect(blockedBy([])).toBeNull();
  });
});

describe('days between dates', () => {
  it('counts whole days, across months and years', () => {
    expect(daysBetween('2026-12-08', '2026-12-09')).toBe(1);
    expect(daysBetween('2026-12-08', '2027-01-07')).toBe(30);
    expect(daysBetween('2026-12-08', '2026-12-01')).toBe(-7);
  });
});

describe('reviewing a delivery as a whole', () => {
  it('asks for a second person when the goods arrive warmer than the limit', () => {
    expect(reviewDelivery({ temperatureC: 9.5, temperatureLimitC: 5, anyRefused: false, photoRequired: false, attachments: 0 })[0]).toMatchObject({ kind: 'temperature', level: 'approval' });
    expect(reviewDelivery({ temperatureC: 4, temperatureLimitC: 5, anyRefused: false, photoRequired: false, attachments: 0 })).toEqual([]);
    expect(reviewDelivery({ temperatureC: 20, temperatureLimitC: null, anyRefused: false, photoRequired: false, attachments: 0 })).toEqual([]);
    expect(reviewDelivery({ temperatureC: null, temperatureLimitC: 5, anyRefused: false, photoRequired: false, attachments: 0 })).toEqual([]);
  });
  it('needs a photograph or paper for refused goods only when the company asks for one', () => {
    expect(reviewDelivery({ temperatureC: null, temperatureLimitC: null, anyRefused: true, photoRequired: true, attachments: 0 })[0]).toMatchObject({ kind: 'evidence', level: 'blocked' });
    expect(reviewDelivery({ temperatureC: null, temperatureLimitC: null, anyRefused: true, photoRequired: true, attachments: 1 })).toEqual([]);
    expect(reviewDelivery({ temperatureC: null, temperatureLimitC: null, anyRefused: true, photoRequired: false, attachments: 0 })).toEqual([]);
  });
});
