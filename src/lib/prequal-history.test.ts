import { describe, expect, it } from 'vitest';
import { historyWords } from './prequal-history';

describe('how an application step reads to the vendor', () => {
  it('says what happened in plain words, with the company’s reason and the evaluator’s own words apart', () => {
    expect(historyWords('prequalification_rejected', {}, { description: 'The business failed our verification checks', text: 'Tax number does not match' })).toEqual({ title: 'The application was not accepted', tone: 'bad', detail: 'The business failed our verification checks', quote: 'Tax number does not match' });
  });
  it('writes the dates in words and leaves out what is not there', () => {
    expect(historyWords('prequalification_revision_requested', { due: '2027-01-13T09:00:00.000Z' }, { description: null, text: 'Add the certificate' })).toMatchObject({ detail: 'Send it again by 13 Jan 2027', quote: 'Add the certificate' });
    expect(historyWords('prequalification_approved', {}, { description: null, text: null })).toMatchObject({ title: 'You are qualified', detail: null, quote: null });
  });
  it('reads an event it does not know instead of failing', () => {
    expect(historyWords('prequalification_something_new', {}, { description: null, text: null }).title).toBe('Something new');
  });
});
