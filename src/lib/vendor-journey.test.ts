import { describe, expect, it } from 'vitest';
import { buildJourney, latestRejection, type JourneyEvent } from './vendor-journey';

const e = (id: number, event: string, over: Partial<JourneyEvent> = {}): JourneyEvent => ({ id, event, at: `2026-12-14T0${String(id)}:00:00Z`, reasonText: null, reasonLabel: null, data: {}, by: null, ...over });

describe('the vendor’s account of its application', () => {
  it('keeps every refusal and what the vendor did between them, in order', () => {
    const items = buildJourney(
      [
        e(1, 'registered'),
        e(2, 'section_saved'),
        e(3, 'profile_submitted', { data: { version: 1 } }),
        e(4, 'review_started'),
        e(5, 'rejected', { reasonLabel: 'The business failed our verification checks', reasonText: 'The tax number does not match.' }),
        e(6, 'review_requested', { reasonText: 'first' }),
        e(7, 'review_reopened', { reasonText: 'Fix the tax number.' }),
        e(8, 'profile_submitted', { data: { version: 2 } }),
        e(9, 'rejected', { reasonLabel: null, reasonText: 'Still the wrong number.' }),
      ],
      [{ message: 'The number was a typing mistake.', files: [{ id: 'f1', fileName: 'certificate.pdf' }] }],
    );
    expect(items.map((i) => i.title)).toEqual([
      'You registered your business',
      'You sent your profile for review',
      'Your application was not accepted',
      'You asked for a second look',
      'We opened your application again',
      'You sent your profile for review (sent again, version 2)',
      'Your application was not accepted',
    ]);
    expect(items[2]).toMatchObject({ detail: 'The business failed our verification checks', quote: 'The tax number does not match.' });
    expect(items[3]).toMatchObject({ quote: 'The number was a typing mistake.', files: [{ id: 'f1', fileName: 'certificate.pdf' }] });
    expect(items[6]).toMatchObject({ detail: 'Still the wrong number.', quote: null });
  });

  it('leaves out steps that mean nothing to the vendor', () => {
    expect(buildJourney([e(1, 'section_saved'), e(2, 'review_started'), e(3, 'document_verified'), e(4, 'file_opened')], [])).toEqual([]);
  });

  it('pairs each request with its message in the order asked, and never invents one', () => {
    const items = buildJourney([e(1, 'review_requested', { reasonText: 'one' }), e(2, 'review_requested', { reasonText: 'two' })], [{ message: 'one', files: [] }]);
    expect(items.map((i) => i.quote)).toEqual(['one', 'two']);
  });

  it('finds the latest refusal for the card that says where the vendor stands', () => {
    const items = buildJourney([e(1, 'rejected', { reasonText: 'old' }), e(2, 'rejected', { reasonLabel: 'The business is not one we can buy from', reasonText: 'new' })], []);
    expect(latestRejection(items)).toEqual({ reason: 'The business is not one we can buy from', comment: 'new' });
    expect(latestRejection([])).toBeNull();
  });

  it('uses plain language and names the reviewer, vendor and rejected document', () => {
    const items = buildJourney([
      e(1, 'rejected', { by: 'Amina Wanjiku', reasonLabel: 'The business failed our verification checks', reasonText: 'The tax number does not match.' }),
      e(2, 'review_requested', { reasonText: 'The number was a typing mistake.' }),
      e(3, 'document_uploaded', { data: { type: 'Tax certificate' } }),
      e(4, 'document_rejected', { data: { documentName: 'Tax certificate' }, reasonText: 'The number is still unclear.' }),
    ], [{ message: 'The number was a typing mistake.', files: [] }]);
    expect(items[0]).toMatchObject({ by: 'Amina Wanjiku', detail: 'The business failed our verification checks', quote: 'The tax number does not match.' });
    expect(items[1]).toMatchObject({ title: 'You asked for a second look', by: 'the vendor', quote: 'The number was a typing mistake.' });
    expect(items[2].title).toBe('You uploaded Tax certificate');
    expect(items[3]).toMatchObject({ title: 'Tax certificate was rejected', quote: 'The number is still unclear.' });
  });
});
