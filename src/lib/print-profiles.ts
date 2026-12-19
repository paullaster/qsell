import { has, isRecord } from '@/lib/values';

/**
 * How each kind of document is printed: on which printer, on what paper, how many copies come out by themselves and who may print
 * it again. Pure rules only; where the choices are stored and who is let through is the server's business.
 */

export const PRINT_DOCUMENTS = [
  'invoice',
  'proforma',
  'quotation',
  'cash_receipt',
  'payment_receipt',
  'credit_note',
  'return_note',
  'delivery_note',
  'stock_transfer',
] as const;
export type PrintDocument = (typeof PRINT_DOCUMENTS)[number];

export const isPrintDocument = (value: unknown): value is PrintDocument => PRINT_DOCUMENTS.some((d) => d === value);

export const PRINT_DOCUMENT_LABELS: Record<PrintDocument, string> = {
  invoice: 'Tax invoice',
  proforma: 'Proforma invoice',
  quotation: 'Quotation',
  cash_receipt: 'Receipt for a cash sale',
  payment_receipt: 'Payment receipt',
  credit_note: 'Credit note',
  return_note: 'Return note',
  delivery_note: 'Delivery note',
  stock_transfer: 'Stock transfer note',
};

export const PRINTER_TYPES = ['office', 'thermal', 'etr', 'pdq', 'other'] as const;
export type PrinterType = (typeof PRINTER_TYPES)[number];

export const PRINTER_TYPE_LABELS: Record<PrinterType, string> = {
  office: 'Office printer (laser or inkjet)',
  thermal: 'Thermal receipt printer',
  etr: 'ETR / fiscal printer',
  pdq: 'PDQ or handheld POS',
  other: 'Other',
};

export const PAPER_PRESETS = [
  'a0',
  'a1',
  'a2',
  'a3',
  'a4',
  'a5',
  'a6',
  'letter',
  'roll80',
  'roll76',
  'roll58',
  'custom',
] as const;
export type PaperPreset = (typeof PAPER_PRESETS)[number];

export const PAPER_PRESET_LABELS: Record<PaperPreset, string> = {
  a0: 'A0 (841 × 1189 mm)',
  a1: 'A1 (594 × 841 mm)',
  a2: 'A2 (420 × 594 mm)',
  a3: 'A3 (297 × 420 mm)',
  a4: 'A4 (210 × 297 mm)',
  a5: 'A5 (148 × 210 mm)',
  a6: 'A6 (105 × 148 mm)',
  letter: 'Letter (216 × 279 mm)',
  roll80: '80 mm roll',
  roll76: '76 mm roll',
  roll58: '58 mm roll',
  custom: 'Another size',
};

/** A roll has a width and no fixed length: the page is cut to what is printed. */
const PRESET_SIZE: Record<
  Exclude<PaperPreset, 'custom'>,
  { widthMm: number; heightMm: number | null }
> = {
  a0: { widthMm: 841, heightMm: 1189 },
  a1: { widthMm: 594, heightMm: 841 },
  a2: { widthMm: 420, heightMm: 594 },
  a3: { widthMm: 297, heightMm: 420 },
  a4: { widthMm: 210, heightMm: 297 },
  a5: { widthMm: 148, heightMm: 210 },
  a6: { widthMm: 105, heightMm: 148 },
  letter: { widthMm: 216, heightMm: 279 },
  roll80: { widthMm: 80, heightMm: null },
  roll76: { widthMm: 76, heightMm: null },
  roll58: { widthMm: 58, heightMm: null },
};

export const PAPER_LIMITS = {
  minWidthMm: 40,
  maxWidthMm: 1200,
  minHeightMm: 60,
  maxHeightMm: 1700,
} as const;
export const COPIES_LIMITS = { min: 1, max: 10 } as const;
/** Paper at least this wide gets the full page design; anything narrower gets the single-column slip. */
export const FULL_PAGE_MIN_WIDTH_MM = 130;

export const REPRINT_RULES = ['anyone', 'permission', 'never'] as const;
export type ReprintRule = (typeof REPRINT_RULES)[number];
export const REPRINT_RULE_LABELS: Record<ReprintRule, string> = {
  anyone: 'Anyone who can print it',
  permission: 'Only people allowed to reprint',
  never: 'Nobody; the first printout is the only one',
};

export interface PaperChoice {
  preset: PaperPreset;
  /** Only read when the preset is "custom"; the other presets fix their own size. */
  widthMm: number;
  /** Null: a roll that is cut to length. */
  heightMm: number | null;
}

export interface PrintProfile {
  printerType: PrinterType;
  /** What the person calls the printer, so the right one is picked at the counter ("Front till", "Gate ETR"). */
  printerName: string;
  paper: PaperChoice;
  /** Copies that come out together when the document is first printed; the first is the original. */
  copies: number;
  /** The most copies one person may ask for at a time. */
  maxCopiesAtOnce: number;
  reprint: ReprintRule;
  /** The word that marks every printout after the original. */
  copyWord: string;
  /** For the till receipt: print as soon as the sale is complete, without pressing Print. */
  printAfterSale: boolean;
}

export type PrintProfiles = Record<PrintDocument, PrintProfile>;

const DEFAULT_COPY_WORD = 'COPY';

const officeProfile = (): PrintProfile => ({
  printerType: 'office',
  printerName: '',
  paper: { preset: 'a4', widthMm: 210, heightMm: 297 },
  copies: 1,
  maxCopiesAtOnce: 5,
  reprint: 'permission',
  copyWord: DEFAULT_COPY_WORD,
  printAfterSale: false,
});

const slipProfile = (): PrintProfile => ({
  ...officeProfile(),
  printerType: 'thermal',
  paper: { preset: 'roll80', widthMm: 80, heightMm: null },
});

export const DEFAULT_PRINT_PROFILES: PrintProfiles = {
  invoice: officeProfile(),
  proforma: officeProfile(),
  // A quotation carries no money and staff send it again and again, so anyone may print it; every printout is still counted and marked.
  quotation: { ...officeProfile(), reprint: 'anyone' },
  cash_receipt: slipProfile(),
  payment_receipt: officeProfile(),
  credit_note: officeProfile(),
  return_note: officeProfile(),
  delivery_note: officeProfile(),
  stock_transfer: officeProfile(),
};

const oneOf = <T extends string>(list: readonly T[], value: unknown): T | null =>
  list.find((item) => item === value) ?? null;

const wholeNumber = (value: unknown): number | null =>
  typeof value === 'number' && Number.isInteger(value) ? value : null;

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

/** The paper a choice stands for, with the size of a preset filled in. */
export function paperSize(choice: PaperChoice): { widthMm: number; heightMm: number | null } {
  if (choice.preset === 'custom') return { widthMm: choice.widthMm, heightMm: choice.heightMm };
  return PRESET_SIZE[choice.preset];
}

/** Points (1/72 inch) for the PDF writer. A roll with no length gets `contentHeightPt` once the content has been measured. */
export const mmToPt = (mm: number): number => (mm * 72) / 25.4;

/** Whether this paper takes the full page design or the single-column slip. */
export const isSlipPaper = (choice: PaperChoice): boolean =>
  paperSize(choice).widthMm < FULL_PAGE_MIN_WIDTH_MM;

function paperFrom(source: unknown, fallback: PaperChoice): PaperChoice {
  if (!isRecord(source)) return fallback;
  const preset = oneOf(PAPER_PRESETS, source.preset) ?? fallback.preset;
  if (preset !== 'custom') return { preset, ...PRESET_SIZE[preset] };
  const width = wholeNumber(source.widthMm) ?? fallback.widthMm;
  const rawHeight =
    source.heightMm === null ? null : (wholeNumber(source.heightMm) ?? fallback.heightMm);
  return {
    preset,
    widthMm: clamp(width, PAPER_LIMITS.minWidthMm, PAPER_LIMITS.maxWidthMm),
    heightMm:
      rawHeight === null
        ? null
        : clamp(rawHeight, PAPER_LIMITS.minHeightMm, PAPER_LIMITS.maxHeightMm),
  };
}

/** Reads what was stored into a complete set of profiles; anything missing or out of range falls back to the standard. */
export function resolvePrintProfiles(raw: unknown): PrintProfiles {
  const root = isRecord(raw) ? raw : {};
  return Object.fromEntries(
    PRINT_DOCUMENTS.map((document) => {
      const base = DEFAULT_PRINT_PROFILES[document];
      const source = isRecord(root[document]) ? root[document] : {};
      const maxCopiesAtOnce = clamp(
        wholeNumber(source.maxCopiesAtOnce) ?? base.maxCopiesAtOnce,
        COPIES_LIMITS.min,
        COPIES_LIMITS.max,
      );
      const copies = clamp(
        wholeNumber(source.copies) ?? base.copies,
        COPIES_LIMITS.min,
        maxCopiesAtOnce,
      );
      const word =
        typeof source.copyWord === 'string'
          ? source.copyWord.trim().toUpperCase().slice(0, 16)
          : '';
      const name =
        typeof source.printerName === 'string'
          ? source.printerName.trim().slice(0, 60)
          : base.printerName;
      const profile: PrintProfile = {
        printerType: oneOf(PRINTER_TYPES, source.printerType) ?? base.printerType,
        printerName: name,
        paper: paperFrom(source.paper, base.paper),
        copies,
        maxCopiesAtOnce,
        reprint: oneOf(REPRINT_RULES, source.reprint) ?? base.reprint,
        copyWord: has(word) ? word : DEFAULT_COPY_WORD,
        printAfterSale: typeof source.printAfterSale === 'boolean' ? source.printAfterSale : base.printAfterSale,
      };
      return [document, profile];
    }),
  ) as PrintProfiles;
}

/** What is wrong with a set of profiles a person sent, in a sentence, or null when it can be saved. */
export function printProfilesProblem(raw: unknown): string | null {
  if (!isRecord(raw))
    return 'The printing choices were not understood. Reload the page and try again.';
  for (const document of PRINT_DOCUMENTS) {
    const source = raw[document];
    if (!isRecord(source)) return `Choices for “${PRINT_DOCUMENT_LABELS[document]}” are missing.`;
    const label = PRINT_DOCUMENT_LABELS[document];
    if (oneOf(PRINTER_TYPES, source.printerType) === null)
      return `Choose the printer type for “${label}”.`;
    if (oneOf(REPRINT_RULES, source.reprint) === null) return `Choose who may reprint “${label}”.`;
    const max = wholeNumber(source.maxCopiesAtOnce);
    if (max === null || max < COPIES_LIMITS.min || max > COPIES_LIMITS.max) {
      return `“${label}”: the most copies at once must be from ${String(COPIES_LIMITS.min)} to ${String(COPIES_LIMITS.max)}.`;
    }
    const copies = wholeNumber(source.copies);
    if (copies === null || copies < COPIES_LIMITS.min || copies > max) {
      return `“${label}”: copies after printing must be from ${String(COPIES_LIMITS.min)} to ${String(max)}.`;
    }
    if (typeof source.copyWord === 'string' && source.copyWord.trim().length > 16)
      return `“${label}”: the copy word is too long.`;
    const paper = source.paper;
    if (!isRecord(paper) || oneOf(PAPER_PRESETS, paper.preset) === null)
      return `Choose the paper for “${label}”.`;
    if (paper.preset === 'custom') {
      const width = wholeNumber(paper.widthMm);
      if (width === null || width < PAPER_LIMITS.minWidthMm || width > PAPER_LIMITS.maxWidthMm) {
        return `“${label}”: the paper width must be from ${String(PAPER_LIMITS.minWidthMm)} to ${String(PAPER_LIMITS.maxWidthMm)} mm.`;
      }
      if (paper.heightMm !== null) {
        const height = wholeNumber(paper.heightMm);
        if (
          height === null ||
          height < PAPER_LIMITS.minHeightMm ||
          height > PAPER_LIMITS.maxHeightMm
        ) {
          return `“${label}”: the paper height must be from ${String(PAPER_LIMITS.minHeightMm)} to ${String(PAPER_LIMITS.maxHeightMm)} mm, or left empty for a roll.`;
        }
      }
    }
  }
  return null;
}

/** The mark on one printout: the first is the original, every later one says it is a copy and which. */
export function copyMark(copyNo: number, copyWord: string): string {
  if (copyNo <= 1) return 'ORIGINAL';
  const word = copyWord.trim();
  return `${word === '' ? DEFAULT_COPY_WORD : word} ${String(copyNo)}`;
}

export type ReprintDecision = { ok: true } | { ok: false; reason: string };

/**
 * Whether this person may print now. The first printout of a document is never held back; a later one follows the document's
 * rule. `printedBefore` is how many printouts exist already.
 */
export function mayPrint(
  rule: ReprintRule,
  printedBefore: number,
  canReprint: boolean,
): ReprintDecision {
  if (printedBefore <= 0) return { ok: true };
  if (rule === 'anyone') return { ok: true };
  if (rule === 'never')
    return {
      ok: false,
      reason: 'This document has been printed already and the settings allow only one printout.',
    };
  if (canReprint) return { ok: true };
  return {
    ok: false,
    reason: 'This document has been printed already. You need permission to print it again.',
  };
}

/** The copy numbers a request takes, in order: `count` printouts after the `printedBefore` that exist. */
export function nextCopyNumbers(printedBefore: number, count: number): number[] {
  return Array.from({ length: Math.max(0, count) }, (_, i) => printedBefore + i + 1);
}

/** What a renderer is told about one printout: the paper, and one mark for each copy (the first is "ORIGINAL"). */
export interface PrintOptions {
  paper: PaperChoice;
  marks: string[];
}
