import { describe, expect, it } from 'vitest';
import { IMPORT_MAX, canSeeLead, computeScore, parseLeadPaste, readLead, readLeadFilter, readScoreRule } from './crm-leads';

const SRC = '0b6d6a0e-3a4f-4c75-8f0e-2f6a1c1d9a11';

describe('readLead', () => {
  it('needs a name and one way to reach the person, and stores the phone in international form', () => {
    expect(readLead({ name: 'Achieng', phone: '0712345678' })).toMatchObject({ ok: true, value: { phone: '+254712345678' } });
    expect(readLead({ name: ' ', phone: '0712345678' }).ok).toBe(false);
    expect(readLead({ name: 'A' }).ok).toBe(false);
    expect(readLead({ name: 'A', email: 'nope' }).ok).toBe(false);
    expect(readLead({ name: 'A', phone: '123' }).ok).toBe(false);
    expect(readLead({ name: 'A', phone: '0712345678', sourceId: 'x' }).ok).toBe(false);
  });
});

describe('computeScore', () => {
  const lead = { phone: '+254712345678', email: null, interest: 'Maize flour', businessName: null, sourceId: SRC };
  it('adds the points of every rule that applies and says why', () => {
    const r = computeScore(lead, [{ kind: 'has_phone', sourceId: null, points: 10 }, { kind: 'has_email', sourceId: null, points: 5 }, { kind: 'has_interest', sourceId: null, points: 20 }, { kind: 'source', sourceId: SRC, points: -3 }], () => 'Referral');
    expect(r.score).toBe(27);
    expect(r.reasons).toEqual(['Has a phone number: +10', 'Says what they want: +20', 'Came from Referral: -3']);
  });
  it('scores 0 with no rules', () => expect(computeScore(lead, [], () => '')).toEqual({ score: 0, reasons: [] }));
});

describe('readScoreRule', () => {
  it('takes whole points other than 0 and a source for the source kind', () => {
    expect(readScoreRule({ kind: 'has_phone', points: 5 }).ok).toBe(true);
    expect(readScoreRule({ kind: 'has_phone', points: 0 }).ok).toBe(false);
    expect(readScoreRule({ kind: 'has_phone', points: 2.5 }).ok).toBe(false);
    expect(readScoreRule({ kind: 'has_phone', points: 500 }).ok).toBe(false);
    expect(readScoreRule({ kind: 'source', points: 5 }).ok).toBe(false);
    expect(readScoreRule({ kind: 'source', sourceId: SRC, points: 5 }).ok).toBe(true);
    expect(readScoreRule({ kind: 'luck', points: 5 }).ok).toBe(false);
  });
});

describe('parseLeadPaste', () => {
  it('reads lines by tab or comma in the default order, with line numbers kept', () => {
    const r = parseLeadPaste('Achieng\t0712345678\ta@b.co\tShop\tReferral\tSugar\nBroken line\nOtieno,0722000111');
    expect(r.rows.map((x) => [x.line, x.input.name, x.sourceName])).toEqual([[1, 'Achieng', 'Referral'], [3, 'Otieno', null]]);
    expect(r.problems).toEqual([{ line: 2, error: expect.stringContaining('phone number or an email') as unknown }]);
  });
  it('lets a first line of column names set the order', () => {
    const r = parseLeadPaste('Email,Name,Phone\nz@y.co,Wafula,\n');
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]?.input).toMatchObject({ name: 'Wafula', email: 'z@y.co' });
    expect(r.rows[0]?.line).toBe(2);
  });
  it('refuses a list over the limit and ignores empty lines', () => {
    expect(parseLeadPaste('\n\n').rows).toHaveLength(0);
    expect(parseLeadPaste(Array.from({ length: IMPORT_MAX + 1 }, (_, n) => `L${String(n)},07${String(10000000 + n)}`).join('\n')).tooMany).toBe(true);
  });
});

describe('readLeadFilter and canSeeLead', () => {
  it('ignores what it cannot read', () => expect(readLeadFilter({ status: 'x', owner: 'someone', sourceId: 'q', sort: 'z' })).toEqual({ query: '', status: '', sourceId: '', owner: '', sort: 'newest' }));
  it('shows a person their own and unowned leads under the own scope, and everything otherwise', () => {
    expect(canSeeLead('own', false, 'u1', 'u1')).toBe(true);
    expect(canSeeLead('own', false, 'u1', null)).toBe(true);
    expect(canSeeLead('own', false, 'u1', 'u2')).toBe(false);
    expect(canSeeLead('own', true, 'u1', 'u2')).toBe(true);
    expect(canSeeLead('all', false, 'u1', 'u2')).toBe(true);
  });
});
