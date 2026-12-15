import { describe, expect, it } from 'vitest';
import { initialsOf, personStanding, roleWords, tookWords } from './vendor-rounds';

describe('vendor application words', () => {
  it('says how long a decision took in the largest whole unit', () => {
    expect(tookWords('2026-12-14T02:00:00Z', '2026-12-14T02:00:20Z')).toBe('under a minute');
    expect(tookWords('2026-12-14T02:00:00Z', '2026-12-14T02:01:00Z')).toBe('1 minute');
    expect(tookWords('2026-12-14T02:00:00Z', '2026-12-14T05:30:00Z')).toBe('3 hours');
    expect(tookWords('2026-12-10T02:00:00Z', '2026-12-14T03:00:00Z')).toBe('4 days');
  });
  it('says nothing when the times make no sense', () => {
    expect(tookWords('2026-12-14T02:00:00Z', '2026-12-13T02:00:00Z')).toBeNull();
    expect(tookWords('x', 'y')).toBeNull();
  });
  it('names the portal roles, and leaves an unknown one as it is', () => {
    expect(roleWords('readonly')).toBe('Read only');
    expect(roleWords('auditor')).toBe('auditor');
  });

  it('says where a person with a login stands, and what needs attention', () => {
    expect(personStanding({ status: 'active', joined: true }).main.text).toBe('Active');
    expect(personStanding({ status: 'removed', joined: true }).main.text).toBe('Removed');
    expect(personStanding({ status: 'expired', joined: false }).main.text).toBe('Invitation expired');
    expect(personStanding({ status: 'active', joined: false, deliveryStatus: 'failed', expired: true })).toEqual({ main: { text: 'Invited, not joined', tone: 'sky' }, attention: ['The email did not arrive', 'The invitation has expired'] });
  });

  it('takes the first letters of a name', () => {
    expect(initialsOf('Skyshape limited')).toBe('SL');
    expect(initialsOf('  wanjiru ')).toBe('W');
    expect(initialsOf('')).toBe('');
  });
});
