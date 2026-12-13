/** Carton prices in a price list, as the screen reads and shows them. Design: docs/architecture/unit-pricing.md. */

export interface UnitBreak {
  fromQty: number;
  price: number;
}

/**
 * Reads the breaks typed for a carton price: "5: 1200, 10: 1150" means from 5 cartons each costs 1,200, from 10 each costs 1,150. Blank is
 * no breaks. Returns the breaks, or what is wrong with the text in words.
 */
export function parseBreaks(text: string): { breaks: UnitBreak[] } | { error: string } {
  const clean = text.trim();
  if (clean === '') return { breaks: [] };
  const breaks: UnitBreak[] = [];
  for (const part of clean.split(/[,;\n]+/)) {
    const bit = part.trim();
    if (bit === '') continue;
    const m = /^(\d+(?:\.\d{1,3})?)\s*[:=]\s*(\d+(?:\.\d{1,4})?)$/.exec(bit);
    if (m === null) return { error: `"${bit}" is not a break. Write it as the number of cartons, a colon and the price of one, like 5: 1200.` };
    breaks.push({ fromQty: Number(m[1]), price: Number(m[2]) });
  }
  breaks.sort((a, b) => a.fromQty - b.fromQty);
  for (let i = 1; i < breaks.length; i += 1) {
    if (breaks[i]?.fromQty === breaks[i - 1]?.fromQty) return { error: 'Two breaks start at the same number. Each break starts higher than the one before.' };
  }
  if (breaks.some((b) => !(b.fromQty > 0))) return { error: 'A break starts above zero.' };
  return { breaks };
}

/** The breaks as they are typed, for editing. */
export function breaksText(breaks: readonly UnitBreak[]): string {
  return breaks.map((b) => `${String(b.fromQty)}: ${String(b.price)}`).join(', ');
}
