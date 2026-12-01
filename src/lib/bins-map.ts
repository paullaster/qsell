/**
 * The map of a layout: which state each bin is in and how bins group into rows. Pure, so the colours can be tested without a screen.
 */

export const MAP_STATES = ['empty', 'partly', 'full', 'blocked', 'retired'] as const;
export type MapState = (typeof MAP_STATES)[number];

export const MAP_STATE_WORDS: Record<MapState, string> = {
  empty: 'Empty',
  partly: 'In use',
  full: 'Full',
  blocked: 'Blocked',
  retired: 'Retired',
};

export interface MapBinInput {
  id: string;
  fullCode: string;
  path: string;
  isActive: boolean;
  blockInbound: boolean;
  blockOutbound: boolean;
  blockCount: boolean;
  capacityWeightKg: number | null;
  capacityVolumeM3: number | null;
  capacityPositions: number | null;
  usedWeightKg: number;
  usedVolumeM3: number;
  usedPositions: number;
}

/** How full a bin is, 0 to 1 or more, by whichever of its limits is closest; null when it has no limit that can be measured. */
export function fullness(bin: MapBinInput): number | null {
  const parts: number[] = [];
  if (bin.capacityWeightKg !== null) parts.push(bin.usedWeightKg / bin.capacityWeightKg);
  if (bin.capacityVolumeM3 !== null) parts.push(bin.usedVolumeM3 / bin.capacityVolumeM3);
  if (bin.capacityPositions !== null) parts.push(bin.usedPositions / bin.capacityPositions);
  return parts.length === 0 ? null : Math.max(...parts);
}

/**
 * Retired comes first, then blocked (any block), then how much is in it. A bin with a limit is full at the limit; a bin with no limit
 * is in use as soon as anything is in it, and never full.
 */
export function mapState(bin: MapBinInput): MapState {
  if (!bin.isActive) return 'retired';
  if (bin.blockInbound || bin.blockOutbound || bin.blockCount) return 'blocked';
  const used = bin.usedWeightKg > 0 || bin.usedVolumeM3 > 0 || bin.usedPositions > 0;
  if (!used) return 'empty';
  const f = fullness(bin);
  return f !== null && f >= 1 ? 'full' : 'partly';
}

export interface MapGroup<T extends MapBinInput> {
  /** The container the bins sit in, as a path ('' when they sit at the top of the location). */
  parent: string;
  bins: T[];
}

/** Bins in rows by the container they sit in, keeping the order they came in (the walking order). */
export function groupForMap<T extends MapBinInput>(bins: readonly T[]): MapGroup<T>[] {
  const groups = new Map<string, T[]>();
  for (const bin of bins) {
    const cut = bin.path.lastIndexOf('/');
    const parent = cut === -1 ? '' : bin.path.slice(0, cut);
    groups.set(parent, [...(groups.get(parent) ?? []), bin]);
  }
  return [...groups].map(([parent, list]) => ({ parent, bins: list }));
}

/** The last part of a bin's path: what is written on its tile. */
export function tileName(bin: Pick<MapBinInput, 'path'>): string {
  return bin.path.slice(bin.path.lastIndexOf('/') + 1);
}

export function countStates(bins: readonly MapBinInput[]): Record<MapState, number> {
  const out: Record<MapState, number> = { empty: 0, partly: 0, full: 0, blocked: 0, retired: 0 };
  for (const b of bins) out[mapState(b)] += 1;
  return out;
}
