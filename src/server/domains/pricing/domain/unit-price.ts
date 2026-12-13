import { resolvePrice } from './resolve';
import type { PriceContext, PriceItemInput, PriceResult, SpecificityWeights, UnitBreaks, UnitTrace } from './types';

type Pair = Parameters<typeof resolvePrice>[2][number];

/**
 * A price list line for a unit, turned into the line of one piece the engine works with: the price and the floor are divided by how many
 * pieces the unit holds (kept unrounded, so the line total comes out exact), and the quantity breaks, which count the unit, are counted
 * in pieces. A break at 5 cartons of 12 starts at 60 pieces.
 */
export function perPieceLine(pair: Pair, size: number): Pair {
  const { line } = pair;
  return {
    header: pair.header,
    line: {
      ...line,
      price: line.price / size,
      floorPrice: line.floorPrice === null ? null : line.floorPrice / size,
      tiers: line.tiers.map((t) => ({ fromQty: t.fromQty * size, price: t.price / size })),
    },
  };
}

const round4 = (n: number): number => Math.round((n + Number.EPSILON) * 1e4) / 1e4;
const money = (n: number): string => n.toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function noted(result: PriceResult, unit: UnitTrace, words: string): PriceResult {
  return { ...result, trace: { ...result.trace, unit, steps: [words, ...result.trace.steps] } };
}

/**
 * Prices a line in a unit other than the base unit. `item.quantity` is in base units; `item.unit` says how the price of one of the
 * unit is found. The engine itself works per base unit, so a price for the unit is turned into a per-piece standard price, kept
 * unrounded, and the engine rounds only the line total: 3 cartons at 1,300 come to exactly 3,900. See docs/architecture/unit-pricing.md.
 *
 * With no price set on the item the unit is priced as the pieces are (the lists and the standard price, as today). With one set:
 *  - 'none': it is the unit's price, and the lists' piece prices and breaks do not reach it;
 *  - 'piece_breaks': it is moved by the share the pieces get from the lists' piece prices and breaks.
 * A price list line that names the unit (`unitPairs`) beats all of this.
 */
export function resolveUnitLine(item: PriceItemInput, ctx: PriceContext, pairs: Pair[], weights: SpecificityWeights, mode: UnitBreaks, unitPairs: Pair[] = []): PriceResult {
  const unit = item.unit;
  const { unit: _unit, ...pieces } = item;
  if (unit === undefined || unit.qtyPerBase === 1) return resolvePrice(pieces, ctx, pairs, weights);
  const base: Omit<UnitTrace, 'how'> = { id: unit.id, code: unit.code, qtyPerBase: unit.qtyPerBase, price: unit.price };

  // A price list that names the unit itself is final: it is the price of one of the unit, with breaks counted in the unit.
  if (unitPairs.length > 0) {
    const named = resolvePrice(pieces, ctx, unitPairs.map((p) => perPieceLine(p, unit.qtyPerBase)), weights);
    if (named.trace.source === 'price_list') {
      return noted(named, { ...base, how: 'list' }, `A price list names the ${unit.code}: the price is for one ${unit.code}, not for its ${String(unit.qtyPerBase)} pieces.`);
    }
  }

  if (unit.price === null) {
    return noted(
      resolvePrice(pieces, ctx, pairs, weights),
      { ...base, how: 'derived' },
      `No price is set for the ${unit.code} on the item: it is priced as ${String(unit.qtyPerBase)} pieces.`,
    );
  }
  const perPiece = unit.price / unit.qtyPerBase;
  if (mode === 'none') {
    return noted(
      resolvePrice({ ...pieces, standardPrice: perPiece }, ctx, [], weights),
      { ...base, how: 'set' },
      `The price of one ${unit.code} is set on the item: ${money(unit.price)}, which is ${money(round4(perPiece))} for each of its ${String(unit.qtyPerBase)} pieces.`,
    );
  }
  const withLists = resolvePrice(pieces, ctx, pairs, weights);
  const standard = resolvePrice(pieces, ctx, [], weights);
  if (withLists.unitPrice === null || standard.unitPrice === null || !(standard.unitPrice > 0)) {
    return noted(resolvePrice({ ...pieces, standardPrice: perPiece }, ctx, [], weights), { ...base, how: 'set' }, `The price of one ${unit.code} is set on the item: ${money(unit.price)}.`);
  }
  const share = withLists.unitPrice / standard.unitPrice;
  const out = resolvePrice({ ...pieces, standardPrice: perPiece * share }, ctx, [], weights);
  const floor = withLists.trace.floorPrice ?? null;
  return noted(
    {
      ...out,
      trace: {
        ...out.trace,
        ...(floor === null ? {} : { floorPrice: floor, belowFloor: out.unitPrice !== null && out.unitPrice < floor }),
      },
    },
    { ...base, how: 'scaled', share: round4(share) },
    share === 1
      ? `The price of one ${unit.code} is set on the item: ${money(unit.price)}. The pieces were priced at the standard price, so it is unchanged.`
      : `The price of one ${unit.code} is set on the item: ${money(unit.price)}. The pieces were priced at ${(share * 100).toFixed(2)}% of the standard price by the price lists, so the ${unit.code} is too.`,
  );
}
