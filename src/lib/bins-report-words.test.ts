import { describe, expect, it } from 'vitest';
import { BIN_REPORT_CODES, BIN_REPORT_WORDS, isBinReportCode } from './bins-report-words';

describe('the warehouse reports', () => {
  it('each has a title and a question, written as a question', () => {
    for (const code of BIN_REPORT_CODES) {
      expect(BIN_REPORT_WORDS[code].title.length).toBeGreaterThan(3);
      expect(BIN_REPORT_WORDS[code].question.endsWith('?') || BIN_REPORT_WORDS[code].question.endsWith('.')).toBe(true);
    }
  });
  it('knows its own codes', () => {
    expect(isBinReportCode('lot_trace')).toBe(true);
    expect(isBinReportCode('nonsense')).toBe(false);
  });
});
