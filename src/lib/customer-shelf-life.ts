/** What a customer asks of a batch's remaining life: a share of its whole life, a number of days, both, or neither. Pure. */
export interface ShelfLifeAsk {
  percent: number | null;
  days: number | null;
}

const blank = (v: unknown): boolean => v === undefined || v === null || (typeof v === 'string' && v.trim() === '');

export function checkShelfLife(input: { percent?: unknown; days?: unknown }): { ok: true; value: ShelfLifeAsk } | { ok: false; error: string } {
  let percent: number | null = null;
  let days: number | null = null;
  if (!blank(input.percent)) {
    const n = Number(input.percent);
    if (!Number.isInteger(n) || n < 1 || n > 100) return { ok: false, error: 'The share of life left is a whole number from 1 to 100.' };
    percent = n;
  }
  if (!blank(input.days)) {
    const n = Number(input.days);
    if (!Number.isInteger(n) || n < 0 || n > 3650) return { ok: false, error: 'The days of life left is a whole number from 0 to 3650.' };
    days = n;
  }
  return { ok: true, value: { percent, days } };
}

/** The ask in a sentence, or an empty text when the customer takes any batch. */
export function shelfLifeWords(a: ShelfLifeAsk): string {
  const parts = [a.percent === null ? '' : `at least ${String(a.percent)}% of the life left`, a.days === null ? '' : `at least ${String(a.days)} days left`].filter((x) => x !== '');
  return parts.join(' and ');
}
