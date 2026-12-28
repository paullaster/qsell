import { describe, expect, it } from 'vitest';
import { healthOf } from './crm-health';

const base = { openCases: 0, casesPastTime: 0, lowestRecentScore: false, overdueActivities: 0, daysSinceLastTouch: 3, quietAfterDays: null };

describe('healthOf', () => {
  it('is good with nothing wrong, and says nothing', () => expect(healthOf(base)).toEqual({ level: 'good', reasons: [] }));
  it('is at risk for a case past its time or a low score, with every reason', () => {
    expect(healthOf({ ...base, openCases: 2, casesPastTime: 1 })).toEqual({ level: 'at_risk', reasons: ['1 case is past its service time', '1 case is open'] });
    expect(healthOf({ ...base, lowestRecentScore: true }).level).toBe('at_risk');
  });
  it('is worth a look for open cases and overdue follow-ups', () => {
    expect(healthOf({ ...base, openCases: 3, overdueActivities: 2 })).toEqual({ level: 'watch', reasons: ['3 cases are open', '2 follow-ups are overdue'] });
  });
  it('uses the company’s days of quiet only when it has set them', () => {
    expect(healthOf({ ...base, daysSinceLastTouch: 400 }).level).toBe('good');
    expect(healthOf({ ...base, daysSinceLastTouch: 400, quietAfterDays: 90 })).toEqual({ level: 'watch', reasons: ['Nothing from or for them in 400 days'] });
    expect(healthOf({ ...base, daysSinceLastTouch: 89, quietAfterDays: 90 }).level).toBe('good');
    expect(healthOf({ ...base, daysSinceLastTouch: null, quietAfterDays: 90 }).reasons).toEqual(['No order or contact yet']);
    expect(healthOf({ ...base, daysSinceLastTouch: null }).level).toBe('good');
  });
});
