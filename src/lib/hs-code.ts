/**
 * The Harmonized System (HS) code of an item or a category: the customs classification of the goods. Kept as digits only and shown
 * in the usual groups, "8517.12.00". Four to ten digits are accepted, since the first six are the same worldwide and a country adds
 * its own after them. Pure rules; nothing here reads a database.
 */

export type HsCodeResult = { ok: true; value: string | null } | { ok: false; error: string };

/** What a person typed, as digits only, or null when it was left empty. "8517.12.00" and "8517 12 00" both give "85171200". */
export function normalizeHsCode(raw: string | null | undefined): HsCodeResult {
  const text = (raw ?? '').trim();
  if (text === '') return { ok: true, value: null };
  if (!/^[0-9][0-9 .-]*$/.test(text)) return { ok: false, error: 'An HS code has digits only, for example 8517.12.00.' };
  const digits = text.replace(/[^0-9]/g, '');
  if (digits.length < 4 || digits.length > 10) return { ok: false, error: 'An HS code has between 4 and 10 digits.' };
  return { ok: true, value: digits };
}

/** The stored digits in groups: "85171200" is "8517.12.00". */
export function formatHsCode(digits: string): string {
  const groups = [digits.slice(0, 4), digits.slice(4, 6), digits.slice(6, 8), digits.slice(8, 10)];
  return groups.filter((g) => g !== '').join('.');
}

/** Where an item's HS code comes from: its own, the category it is filed under, or a category above that. */
export interface HsCodeSource {
  code: string;
  from: 'item' | 'category';
  /** The category the code was found on. Null when it is the item's own. */
  categoryName: string | null;
}

/**
 * The code that applies to an item: its own when set, otherwise that of its category, then of the category above, and so on.
 * `chain` runs from the item's own category upward.
 */
export function effectiveHsCode(own: string | null, chain: { name: string; hsCode: string | null }[]): HsCodeSource | null {
  if (own !== null) return { code: own, from: 'item', categoryName: null };
  const found = chain.find((c) => c.hsCode !== null);
  return found?.hsCode == null ? null : { code: found.hsCode, from: 'category', categoryName: found.name };
}
