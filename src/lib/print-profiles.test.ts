import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PRINT_PROFILES,
  PRINT_DOCUMENTS,
  copyMark,
  isSlipPaper,
  mayPrint,
  nextCopyNumbers,
  paperSize,
  printProfilesProblem,
  resolvePrintProfiles,
} from './print-profiles';

describe('copyMark', () => {
  it('calls the first printout the original and numbers the rest', () => {
    expect(copyMark(1, 'COPY')).toBe('ORIGINAL');
    expect(copyMark(2, 'COPY')).toBe('COPY 2');
    expect(copyMark(3, 'DUPLICATE')).toBe('DUPLICATE 3');
  });
  it('falls back to COPY when the word is blank', () => {
    expect(copyMark(2, '  ')).toBe('COPY 2');
  });
});

describe('mayPrint', () => {
  it('never holds back the first printout', () => {
    expect(mayPrint('never', 0, false)).toEqual({ ok: true });
  });
  it('lets anyone reprint when the rule is anyone', () => {
    expect(mayPrint('anyone', 3, false)).toEqual({ ok: true });
  });
  it('needs the permission to reprint when the rule says so', () => {
    expect(mayPrint('permission', 1, false).ok).toBe(false);
    expect(mayPrint('permission', 1, true)).toEqual({ ok: true });
  });
  it('refuses every reprint when the rule is never, even with permission', () => {
    expect(mayPrint('never', 1, true).ok).toBe(false);
  });
});

describe('nextCopyNumbers', () => {
  it('continues after what exists', () => {
    expect(nextCopyNumbers(0, 3)).toEqual([1, 2, 3]);
    expect(nextCopyNumbers(2, 2)).toEqual([3, 4]);
    expect(nextCopyNumbers(2, 0)).toEqual([]);
  });
});

describe('resolvePrintProfiles', () => {
  it('gives every document a complete profile from nothing', () => {
    const all = resolvePrintProfiles(undefined);
    expect(Object.keys(all)).toEqual([...PRINT_DOCUMENTS]);
    expect(all.cash_receipt.paper.preset).toBe('roll80');
    expect(all.invoice.paper.preset).toBe('a4');
  });
  it('lets anyone print a quotation again, and keeps the rule for an invoice', () => {
    const all = resolvePrintProfiles(undefined);
    expect(all.quotation.reprint).toBe('anyone');
    expect(all.invoice.reprint).toBe('permission');
  });
  it('keeps a stored choice and repairs a bad one', () => {
    const all = resolvePrintProfiles({
      invoice: {
        printerType: 'etr',
        copies: 99,
        maxCopiesAtOnce: 4,
        copyWord: ' duplicate ',
        reprint: 'nonsense',
      },
    });
    expect(all.invoice.printerType).toBe('etr');
    expect(all.invoice.copies).toBe(4);
    expect(all.invoice.copyWord).toBe('DUPLICATE');
    expect(all.invoice.reprint).toBe(DEFAULT_PRINT_PROFILES.invoice.reprint);
  });
  it('keeps the print-after-sale choice and starts with it off', () => {
    expect(resolvePrintProfiles(undefined).cash_receipt.printAfterSale).toBe(false);
    expect(resolvePrintProfiles({ cash_receipt: { printAfterSale: true } }).cash_receipt.printAfterSale).toBe(true);
    expect(resolvePrintProfiles({ cash_receipt: { printAfterSale: 'yes' } }).cash_receipt.printAfterSale).toBe(false);
  });
  it('clamps a custom paper into the allowed range', () => {
    const all = resolvePrintProfiles({
      credit_note: { paper: { preset: 'custom', widthMm: 5000, heightMm: null } },
    });
    expect(paperSize(all.credit_note.paper)).toEqual({ widthMm: 1200, heightMm: null });
  });
  it('offers the whole A series, each at its true size', () => {
    expect(paperSize({ preset: 'a3', widthMm: 0, heightMm: 0 })).toEqual({ widthMm: 297, heightMm: 420 });
    expect(paperSize({ preset: 'a1', widthMm: 0, heightMm: 0 })).toEqual({ widthMm: 594, heightMm: 841 });
    expect(paperSize({ preset: 'a6', widthMm: 0, heightMm: 0 })).toEqual({ widthMm: 105, heightMm: 148 });
  });
});

describe('paper', () => {
  it('knows which paper takes the slip design', () => {
    expect(isSlipPaper({ preset: 'roll58', widthMm: 58, heightMm: null })).toBe(true);
    expect(isSlipPaper({ preset: 'a4', widthMm: 210, heightMm: 297 })).toBe(false);
    expect(isSlipPaper({ preset: 'custom', widthMm: 112, heightMm: 150 })).toBe(true);
    expect(isSlipPaper({ preset: 'a5', widthMm: 148, heightMm: 210 })).toBe(false);
  });
});

describe('printProfilesProblem', () => {
  const good = () =>
    JSON.parse(JSON.stringify(DEFAULT_PRINT_PROFILES)) as Record<string, Record<string, unknown>>;
  const set = (
    all: Record<string, Record<string, unknown>>,
    doc: string,
    patch: Record<string, unknown>,
  ) => Object.assign(all, { [doc]: { ...all[doc], ...patch } });
  it('accepts the defaults', () => {
    expect(printProfilesProblem(good())).toBeNull();
  });
  it('names the document and the fault', () => {
    const bad = good();
    set(bad, 'credit_note', { paper: { preset: 'custom', widthMm: 10, heightMm: null } });
    expect(printProfilesProblem(bad)).toMatch(/Credit note.*paper width/);
  });
  it('refuses more automatic copies than may be asked for at once', () => {
    const bad = good();
    set(bad, 'invoice', { copies: 6, maxCopiesAtOnce: 5 });
    expect(printProfilesProblem(bad)).toMatch(/Tax invoice.*copies/);
  });
  it('refuses a missing document', () => {
    const bad = good();
    delete bad.proforma;
    expect(printProfilesProblem(bad)).toMatch(/Proforma/);
  });
});
