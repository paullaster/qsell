/**
 * Splitting an amount between product posting groups. An item whose posting group is not set posts under the company's default
 * group, so a company that never sets one gets exactly the one line it always had.
 */

/**
 * Shares an amount of cents out by weight, to the cent: each gets its proportion rounded down and the cents left over go, one each,
 * to the largest remainders (the earlier one first on a tie). The parts always add up to the whole.
 */
export function allocateCents(totalCents: number, weights: readonly number[]): number[] {
  if (weights.length === 0) return [];
  const sum = weights.reduce((n, w) => n + w, 0);
  if (!Number.isFinite(sum) || sum <= 0) {
    // Nothing to go by: the first takes it all.
    return weights.map((_, i) => (i === 0 ? totalCents : 0));
  }
  const sign = totalCents < 0 ? -1 : 1;
  const abs = Math.abs(totalCents);
  const exact = weights.map((w) => (abs * Math.max(w, 0)) / sum);
  const parts = exact.map((x) => Math.floor(x + 1e-9));
  let left = abs - parts.reduce((n, p) => n + p, 0);
  const order = exact.map((x, i) => ({ i, rest: x - Math.floor(x + 1e-9) })).sort((a, b) => (a.rest === b.rest ? a.i - b.i : b.rest - a.rest));
  for (const { i } of order) {
    if (left <= 0) break;
    parts[i] = (parts[i] ?? 0) + 1;
    left -= 1;
  }
  return parts.map((p) => p * sign);
}

export interface GroupWeight {
  /** The product posting group code, or null for the company's default group. */
  group: string | null;
  weight: number;
}

/** Adds up weights that name the same group, in the order the groups first appear. */
export function weightsByGroup(items: readonly GroupWeight[]): GroupWeight[] {
  const out = new Map<string, GroupWeight>();
  for (const it of items) {
    const key = it.group ?? '';
    const have = out.get(key);
    if (have === undefined) out.set(key, { group: it.group, weight: it.weight });
    else have.weight += it.weight;
  }
  return [...out.values()];
}

export interface GroupShare {
  group: string | null;
  cents: number;
}

/** An amount shared out over the groups of the items behind it, to the cent. */
export function shareByGroup(totalCents: number, items: readonly GroupWeight[]): GroupShare[] {
  const groups = weightsByGroup(items);
  const parts = allocateCents(totalCents, groups.map((g) => g.weight));
  return groups.map((g, i) => ({ group: g.group, cents: parts[i] ?? 0 })).filter((s) => s.cents !== 0);
}
