import { describe, expect, it } from 'vitest';
import type { SurveyQuestionCopy } from '@/server/db/drizzle/schema';
import { isAlert, isPassed, netPromoter, readAnswers, readQuestions, readSend, readTemplate } from './crm-surveys';

const Q = (over: Partial<SurveyQuestionCopy> & { id: string; type: SurveyQuestionCopy['type'] }): SurveyQuestionCopy => ({ text: `Question ${over.id}`, required: false, options: [], weight: 1, ...over });
const questions = [
  Q({ id: 'a', type: 'rating', required: true }),
  Q({ id: 'b', type: 'nps' }),
  Q({ id: 'c', type: 'yes_no', weight: 2 }),
  Q({ id: 'd', type: 'choice', options: [{ label: 'Great', score: 100 }, { label: 'Fine', score: 50 }, { label: 'Poor', score: 0 }] }),
  Q({ id: 'e', type: 'text', weight: 0 }),
];

describe('readAnswers', () => {
  it('scores answers by their weights and takes the net promoter answer and the written words', () => {
    const r = readAnswers(questions, { a: 5, b: '9', c: 'yes', d: 'Fine', e: ' Late again ' });
    expect(r).toMatchObject({ ok: true, value: { nps: 9, comment: 'Late again', answers: { a: 5, b: 9, c: 'yes', d: 'Fine', e: 'Late again' } } });
    // rating 5 = 100, nps 9 = 90, yes (weight 2) = 100 twice, Fine = 50: (100 + 90 + 200 + 50) / 5
    expect(r.ok && r.value.scorePercent).toBe(88);
  });
  it('leaves unanswered optional questions out of the score, and refuses a missing required one', () => {
    expect(readAnswers(questions, { a: 1 })).toMatchObject({ ok: true, value: { scorePercent: 0 } });
    expect(readAnswers(questions, { b: 10 }).ok).toBe(false);
    expect(readAnswers(questions, {}).ok).toBe(false);
  });
  it('refuses an answer the question does not allow, and ignores ids that are not questions', () => {
    expect(readAnswers(questions, { a: 6 }).ok).toBe(false);
    expect(readAnswers(questions, { a: 3, b: 11 }).ok).toBe(false);
    expect(readAnswers(questions, { a: 3, c: 'maybe' }).ok).toBe(false);
    expect(readAnswers(questions, { a: 3, d: 'Excellent' }).ok).toBe(false);
    const r = readAnswers(questions, { a: 3, 'not-a-question': 'x' });
    expect(r.ok && Object.keys(r.value.answers)).toEqual(['a']);
  });
  it('gives no score when nothing scored was answered', () => {
    expect(readAnswers([Q({ id: 't', type: 'text', weight: 0 })], { t: 'Words only' })).toMatchObject({ ok: true, value: { scorePercent: null } });
  });
});

describe('net promoter, alerts and pass marks', () => {
  it('counts promoters against detractors', () => {
    expect(netPromoter([10, 9, 8, 6, 3])).toBe(0);
    expect(netPromoter([10, 10, 9])).toBe(100);
    expect(netPromoter([0, 5, 6])).toBe(-100);
    expect(netPromoter([])).toBeNull();
  });
  it('raises an alert only with a threshold and a score at or below it, and marks a pass only with a pass mark', () => {
    expect(isAlert(40, 50)).toBe(true);
    expect(isAlert(50, 50)).toBe(true);
    expect(isAlert(51, 50)).toBe(false);
    expect(isAlert(10, null)).toBe(false);
    expect(isAlert(null, 50)).toBe(false);
    expect(isPassed(70, 70)).toBe(true);
    expect(isPassed(69, 70)).toBe(false);
    expect(isPassed(90, null)).toBeNull();
  });
});

describe('readQuestions and readTemplate', () => {
  const good = { text: 'How was it?', type: 'rating', required: true };
  it('reads questions, and refuses a choice without options, a bad weight and too many', () => {
    expect(readQuestions([good])).toMatchObject({ ok: true, value: [{ type: 'rating', weight: 1 }] });
    expect(readQuestions([]).ok).toBe(false);
    expect(readQuestions([{ text: ' ', type: 'rating' }]).ok).toBe(false);
    expect(readQuestions([{ text: 'x', type: 'choice', options: [{ label: 'A', score: 1 }] }]).ok).toBe(false);
    expect(readQuestions([{ text: 'x', type: 'choice', options: [{ label: 'A', score: 1 }, { label: 'a', score: 2 }] }]).ok).toBe(false);
    expect(readQuestions([{ ...good, weight: 500 }]).ok).toBe(false);
    expect(readQuestions(Array.from({ length: 61 }, () => good)).ok).toBe(false);
    expect(readQuestions([{ text: 'Anything else?', type: 'text', weight: 9 }])).toMatchObject({ ok: true, value: [{ weight: 0 }] });
  });
  it('keeps surveys and assessments apart, and needs the link in the words sent with a survey', () => {
    const base = { name: 'After a case', questions: [good] };
    expect(readTemplate({ ...base, kind: 'survey', invitationText: 'Tell us how we did: {link}', alertAtOrBelowPercent: 40, sendOnCaseResolved: true, linkDays: 14 }).ok).toBe(true);
    expect(readTemplate({ ...base, kind: 'survey', invitationText: 'Tell us how we did' }).ok).toBe(false);
    expect(readTemplate({ ...base, kind: 'survey', passPercent: 70 }).ok).toBe(false);
    expect(readTemplate({ ...base, kind: 'assessment', passPercent: 70 }).ok).toBe(true);
    expect(readTemplate({ ...base, kind: 'assessment', sendOnCaseResolved: true }).ok).toBe(false);
    expect(readTemplate({ ...base, kind: 'assessment', alertAtOrBelowPercent: 30 }).ok).toBe(false);
    expect(readTemplate({ ...base, kind: 'survey', linkDays: 900 }).ok).toBe(false);
    expect(readTemplate({ ...base, kind: 'novel' }).ok).toBe(false);
  });
  it('reads a send', () => {
    const id = '0b6d6a0e-3a4f-4c75-8f0e-2f6a1c1d9a11';
    expect(readSend({ templateId: id, customerId: id, channel: 'sms' }).ok).toBe(true);
    expect(readSend({ templateId: id, customerId: id, channel: 'pigeon' }).ok).toBe(false);
    expect(readSend({ templateId: 'x', customerId: id, channel: 'sms' }).ok).toBe(false);
  });
});
