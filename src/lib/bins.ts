/**
 * Bins, zones and put-away: the rules that need no database. Design: docs/architecture/bins-and-putaway.md.
 */

export const BIN_MODES = ['off', 'track', 'directed'] as const;
export type BinMode = (typeof BIN_MODES)[number];

/** How stock that cannot be sold (quarantine, damaged) is kept: marked inside the location's own bins, or in a location of its own. */
export const UNAVAILABLE_HANDLING = ['column', 'locations'] as const;
export type UnavailableHandling = (typeof UNAVAILABLE_HANDLING)[number];

/** Who chooses the bin when a sale takes stock in Track mode: the system by rule, or a person afterwards on the move screen. */
export const BIN_PICKING = ['system', 'manual'] as const;
export type BinPicking = (typeof BIN_PICKING)[number];

export const MAX_BIN_LEVELS = 5;
/** The most bins one run of the layout wizard makes. Larger layouts are imported. */
export const MAX_WIZARD_BINS = 5000;
const MAX_PATTERN_VALUES = 999;

export const SYSTEM_BIN_SEGMENT = 'UNASSIGNED';

export const BIN_ROLES = [
  'storage',
  'pick_face',
  'bulk',
  'receiving',
  'dispatch',
  'quarantine',
  'damaged',
  'returns',
  'floor_stack',
  'van_shelf',
] as const;
export type BinRole = (typeof BIN_ROLES)[number];

export const MIXING_RULES = ['any', 'one_product', 'one_lot'] as const;
export type MixingRule = (typeof MIXING_RULES)[number];

export const STORAGE_CLASSES = ['ambient', 'chilled', 'frozen', 'secure', 'hazard'] as const;
export type StorageClass = (typeof STORAGE_CLASSES)[number];

export interface BinRoleDefaults {
  code: string;
  name: string;
  /** Stock in a bin of this role can be sold. */
  countsAsAvailable: boolean;
  allowsReceipt: boolean;
  allowsPutaway: boolean;
  allowsPick: boolean;
  allowsDispatch: boolean;
  allowsCount: boolean;
  defaultMixing: MixingRule;
}

/** What each seeded bin type means (design §7.2). */
export const BIN_ROLE_DEFAULTS: Record<BinRole, BinRoleDefaults> = {
  receiving: {
    code: 'RECEIVING',
    name: 'Receiving',
    countsAsAvailable: false,
    allowsReceipt: true,
    allowsPutaway: false,
    allowsPick: false,
    allowsDispatch: false,
    allowsCount: true,
    defaultMixing: 'any',
  },
  storage: {
    code: 'STORAGE',
    name: 'Storage',
    countsAsAvailable: true,
    allowsReceipt: false,
    allowsPutaway: true,
    allowsPick: true,
    allowsDispatch: false,
    allowsCount: true,
    defaultMixing: 'any',
  },
  pick_face: {
    code: 'PICK',
    name: 'Pick face',
    countsAsAvailable: true,
    allowsReceipt: false,
    allowsPutaway: true,
    allowsPick: true,
    allowsDispatch: false,
    allowsCount: true,
    defaultMixing: 'one_product',
  },
  bulk: {
    code: 'BULK',
    name: 'Bulk reserve',
    countsAsAvailable: true,
    allowsReceipt: false,
    allowsPutaway: true,
    allowsPick: true,
    allowsDispatch: false,
    allowsCount: true,
    defaultMixing: 'one_lot',
  },
  floor_stack: {
    code: 'FLOOR',
    name: 'Floor stack',
    countsAsAvailable: true,
    allowsReceipt: false,
    allowsPutaway: true,
    allowsPick: true,
    allowsDispatch: false,
    allowsCount: true,
    defaultMixing: 'one_lot',
  },
  dispatch: {
    code: 'DISPATCH',
    name: 'Dispatch',
    countsAsAvailable: false,
    allowsReceipt: false,
    allowsPutaway: false,
    allowsPick: false,
    allowsDispatch: true,
    allowsCount: true,
    defaultMixing: 'any',
  },
  returns: {
    code: 'RETURNS',
    name: 'Returns',
    countsAsAvailable: false,
    allowsReceipt: true,
    allowsPutaway: false,
    allowsPick: false,
    allowsDispatch: false,
    allowsCount: true,
    defaultMixing: 'any',
  },
  quarantine: {
    code: 'QUARANTINE',
    name: 'Quarantine',
    countsAsAvailable: false,
    allowsReceipt: false,
    allowsPutaway: true,
    allowsPick: false,
    allowsDispatch: false,
    allowsCount: true,
    defaultMixing: 'any',
  },
  damaged: {
    code: 'DAMAGED',
    name: 'Damaged',
    countsAsAvailable: false,
    allowsReceipt: false,
    allowsPutaway: true,
    allowsPick: false,
    allowsDispatch: false,
    allowsCount: true,
    defaultMixing: 'any',
  },
  van_shelf: {
    code: 'VAN',
    name: 'Van shelf',
    countsAsAvailable: true,
    allowsReceipt: false,
    allowsPutaway: true,
    allowsPick: true,
    allowsDispatch: false,
    allowsCount: true,
    defaultMixing: 'any',
  },
};

export const BIN_ROLE_WORDS: Record<BinRole, string> = {
  receiving: 'Receiving',
  storage: 'Storage',
  pick_face: 'Pick face',
  bulk: 'Bulk reserve',
  floor_stack: 'Floor stack',
  dispatch: 'Dispatch',
  returns: 'Returns',
  quarantine: 'Quarantine',
  damaged: 'Damaged',
  van_shelf: 'Van shelf',
};

export const STORAGE_CLASS_WORDS: Record<StorageClass, string> = {
  ambient: 'Ambient',
  chilled: 'Chilled',
  frozen: 'Frozen',
  secure: 'Secure cage',
  hazard: 'Hazardous',
};

const isIn = <T extends string>(list: readonly T[], value: unknown): value is T =>
  typeof value === 'string' && (list as readonly string[]).includes(value);
export const isBinMode = (v: unknown): v is BinMode => isIn(BIN_MODES, v);
export const isBinRole = (v: unknown): v is BinRole => isIn(BIN_ROLES, v);
export const isMixingRule = (v: unknown): v is MixingRule => isIn(MIXING_RULES, v);
export const isStorageClass = (v: unknown): v is StorageClass => isIn(STORAGE_CLASSES, v);
export const isUnavailableHandling = (v: unknown): v is UnavailableHandling =>
  isIn(UNAVAILABLE_HANDLING, v);
export const isBinPicking = (v: unknown): v is BinPicking => isIn(BIN_PICKING, v);

/** The characters that may join the parts of a bin code. The path used for searching always uses `/`, so a separator never needs escaping there. */
export const CODE_SEPARATORS = ['-', '.', '/', ':'] as const;

const SEGMENT = /^[A-Za-z0-9_]{1,12}$/;

export function isSegment(value: string): boolean {
  return SEGMENT.test(value) && value.toUpperCase() !== SYSTEM_BIN_SEGMENT;
}

export function composeCode(segments: readonly string[], separator: string): string {
  return segments.join(separator);
}

export function composePath(segments: readonly string[]): string {
  return segments.join('/');
}

export interface BinSetupInput {
  levels: unknown;
  separator?: unknown;
  unavailableHandling?: unknown;
  picking?: unknown;
}

export interface CheckedBinSetup {
  levels: string[];
  separator: string;
  unavailableHandling: UnavailableHandling;
  picking: BinPicking;
}

/** Checks how a location names its levels and what it chose for unavailable stock and for who picks the bin. */
export function checkBinSetup(
  input: BinSetupInput,
): { ok: true; setup: CheckedBinSetup } | { ok: false; error: string } {
  if (
    !Array.isArray(input.levels) ||
    input.levels.length < 1 ||
    input.levels.length > MAX_BIN_LEVELS
  ) {
    return {
      ok: false,
      error: `Name between 1 and ${String(MAX_BIN_LEVELS)} levels, for example Zone, Aisle, Rack, Shelf.`,
    };
  }
  const levels: string[] = [];
  for (const raw of input.levels as unknown[]) {
    const name = typeof raw === 'string' ? raw.trim().replace(/\s+/g, ' ') : '';
    if (name === '' || name.length > 24)
      return { ok: false, error: 'Each level needs a name of up to 24 characters.' };
    if (levels.some((l) => l.toLowerCase() === name.toLowerCase()))
      return { ok: false, error: `The level name ${name} is used twice.` };
    levels.push(name);
  }
  const separator = input.separator === undefined || input.separator === '' ? '-' : input.separator;
  if (!isIn(CODE_SEPARATORS, separator))
    return {
      ok: false,
      error: 'Join the parts of a bin code with a dash, a dot, a slash or a colon.',
    };
  const unavailableHandling =
    input.unavailableHandling === undefined ? 'column' : input.unavailableHandling;
  if (!isUnavailableHandling(unavailableHandling))
    return { ok: false, error: 'Choose how stock that cannot be sold is kept.' };
  const picking = input.picking === undefined ? 'system' : input.picking;
  if (!isBinPicking(picking))
    return { ok: false, error: 'Choose who picks the bin when a sale takes stock.' };
  return { ok: true, setup: { levels, separator, unavailableHandling, picking } };
}

/**
 * Turns what a person typed for one level into its list of codes: a list ("Cold, Dry"), a numbered range ("01 to 12") or a lettered
 * range ("A to D"). A single word is a list of one.
 */
export function parsePattern(
  text: unknown,
): { ok: true; values: string[] } | { ok: false; error: string } {
  const raw = typeof text === 'string' ? text.trim() : '';
  if (raw === '')
    return {
      ok: false,
      error: 'Fill in every level you are making, for example A to D, 01 to 12, or Cold, Dry.',
    };
  const range = /^([A-Za-z0-9]+)\s*(?:to|-)\s*([A-Za-z0-9]+)$/i.exec(raw);
  if (range !== null && !raw.includes(',')) {
    const [, from = '', to = ''] = range;
    if (/^\d+$/.test(from) && /^\d+$/.test(to)) {
      const a = Number(from);
      const b = Number(to);
      if (a > b) return { ok: false, error: `${raw} counts down. Write the smaller number first.` };
      if (b - a + 1 > MAX_PATTERN_VALUES)
        return {
          ok: false,
          error: `A level can have at most ${String(MAX_PATTERN_VALUES)} values.`,
        };
      const width = from.startsWith('0') ? Math.max(from.length, to.length) : 0;
      const values = Array.from({ length: b - a + 1 }, (_, i) =>
        String(a + i).padStart(width, '0'),
      );
      return values.every(isSegment)
        ? { ok: true, values }
        : { ok: false, error: `${raw} gives a code that is too long.` };
    }
    if (/^[A-Za-z]$/.test(from) && /^[A-Za-z]$/.test(to)) {
      const upper = from === from.toUpperCase();
      if (upper !== (to === to.toUpperCase()))
        return {
          ok: false,
          error: `Use capital letters for both ends of ${raw}, or small letters for both.`,
        };
      const a = from.charCodeAt(0);
      const b = to.charCodeAt(0);
      if (a > b) return { ok: false, error: `${raw} counts down. Write the earlier letter first.` };
      return {
        ok: true,
        values: Array.from({ length: b - a + 1 }, (_, i) => String.fromCharCode(a + i)),
      };
    }
  }
  const parts = raw.split(',').map((p) => p.trim());
  if (parts.length > MAX_PATTERN_VALUES)
    return { ok: false, error: `A level can have at most ${String(MAX_PATTERN_VALUES)} values.` };
  const seen = new Set<string>();
  for (const part of parts) {
    if (!isSegment(part))
      return {
        ok: false,
        error: `"${part}" cannot be part of a bin code. Use up to 12 letters, digits or underscores, and not ${SYSTEM_BIN_SEGMENT}.`,
      };
    if (seen.has(part.toLowerCase())) return { ok: false, error: `${part} is listed twice.` };
    seen.add(part.toLowerCase());
  }
  return { ok: true, values: parts };
}

export interface PlannedBin {
  /** 1-based depth. */
  level: number;
  segments: string[];
  fullCode: string;
  path: string;
  isLeaf: boolean;
  /** Walking order; only leaves have one. */
  pickSequence: number | null;
}

export interface LayoutPlan {
  nodes: PlannedBin[];
  leafCount: number;
}

/**
 * Every container and bin a layout of patterns would make, in creation order (parents before children). With `snake`, every second
 * aisle (the second level) is walked in reverse so a picker goes up one aisle and down the next. Pure: nothing is stored.
 */
export function planLayout(
  patterns: readonly (readonly string[])[],
  separator: string,
  options: { snake?: boolean; firstSequence?: number } = {},
): { ok: true; plan: LayoutPlan } | { ok: false; error: string } {
  if (patterns.length < 1 || patterns.length > MAX_BIN_LEVELS)
    return { ok: false, error: `A layout has 1 to ${String(MAX_BIN_LEVELS)} levels.` };
  const leafCount = patterns.reduce((n, p) => n * p.length, 1);
  if (leafCount > MAX_WIZARD_BINS)
    return {
      ok: false,
      error: `That would make ${String(leafCount)} bins. The wizard makes at most ${String(MAX_WIZARD_BINS)} at a time; make the layout in parts, or import it.`,
    };
  const nodes: PlannedBin[] = [];
  let sequence = options.firstSequence ?? 1;

  const walk = (depth: number, parents: string[], reverse: boolean) => {
    const values = patterns[depth] ?? [];
    const ordered = reverse ? [...values].reverse() : values;
    ordered.forEach((value, index) => {
      const segments = [...parents, value];
      const isLeaf = depth === patterns.length - 1;
      const node: PlannedBin = {
        level: depth + 1,
        segments,
        fullCode: composeCode(segments, separator),
        path: composePath(segments),
        isLeaf,
        pickSequence: null,
      };
      nodes.push(node);
      if (isLeaf) {
        node.pickSequence = sequence;
        sequence += 1;
        return;
      }
      // The second level decides the direction of everything below it.
      const nextReverse = options.snake === true && depth === 1 ? index % 2 === 1 : reverse;
      walk(depth + 1, segments, nextReverse);
    });
  };
  walk(0, [], false);
  return { ok: true, plan: { nodes, leafCount } };
}

export interface BinSettingsInput {
  binTypeId?: unknown;
  storageClass?: unknown;
  mixing?: unknown;
  ranking?: unknown;
  pickSequence?: unknown;
  capacityUnits?: unknown;
  capacityWeightKg?: unknown;
  capacityVolumeM3?: unknown;
  capacityPositions?: unknown;
}

export interface CheckedBinSettings {
  storageClass: StorageClass;
  mixing: MixingRule | null;
  ranking: number;
  pickSequence: number | null;
  capacityUnits: number | null;
  capacityWeightKg: number | null;
  capacityVolumeM3: number | null;
  capacityPositions: number | null;
}

const optionalPositive = (
  value: unknown,
  what: string,
): { ok: true; value: number | null } | { ok: false; error: string } => {
  if (value === undefined || value === null || value === '') return { ok: true, value: null };
  const n = typeof value === 'number' || typeof value === 'string' ? Number(value) : Number.NaN;
  if (!Number.isFinite(n) || n <= 0 || n > 1_000_000_000)
    return { ok: false, error: `${what} must be a number above zero, or left empty.` };
  return { ok: true, value: Math.round(n * 1000) / 1000 };
};

/** Checks the settings of one bin as typed (capacities are optional; a bin with none has no limit). */
export function checkBinSettings(
  input: BinSettingsInput,
): { ok: true; settings: CheckedBinSettings } | { ok: false; error: string } {
  const storageClass =
    input.storageClass === undefined || input.storageClass === '' ? 'ambient' : input.storageClass;
  if (!isStorageClass(storageClass))
    return { ok: false, error: 'Choose a storage class from the list.' };
  const mixing =
    input.mixing === undefined || input.mixing === null || input.mixing === ''
      ? null
      : input.mixing;
  if (mixing !== null && !isMixingRule(mixing))
    return { ok: false, error: 'Choose what may be mixed in the bin from the list.' };
  const rankingRaw =
    input.ranking === undefined || input.ranking === '' ? 50 : Number(input.ranking);
  if (!Number.isInteger(rankingRaw) || rankingRaw < 1 || rankingRaw > 100)
    return { ok: false, error: 'Ranking is a whole number from 1 to 100.' };
  let pickSequence: number | null = null;
  if (
    input.pickSequence !== undefined &&
    input.pickSequence !== null &&
    input.pickSequence !== ''
  ) {
    const n = Number(input.pickSequence);
    if (!Number.isInteger(n) || n < 1 || n > 10_000_000)
      return { ok: false, error: 'The walking order is a whole number above zero, or left empty.' };
    pickSequence = n;
  }
  const units = optionalPositive(input.capacityUnits, 'Capacity in units');
  if (!units.ok) return units;
  const weight = optionalPositive(input.capacityWeightKg, 'Capacity in kilograms');
  if (!weight.ok) return weight;
  const volume = optionalPositive(input.capacityVolumeM3, 'Capacity in cubic metres');
  if (!volume.ok) return volume;
  const positions = optionalPositive(input.capacityPositions, 'Capacity in positions');
  if (!positions.ok) return positions;
  if (positions.value !== null && !Number.isInteger(positions.value))
    return { ok: false, error: 'Capacity in positions is a whole number.' };
  return {
    ok: true,
    settings: {
      storageClass,
      mixing,
      ranking: rankingRaw,
      pickSequence,
      capacityUnits: units.value,
      capacityWeightKg: weight.value,
      capacityVolumeM3: volume.value,
      capacityPositions: positions.value,
    },
  };
}

/** A segment typed when renaming one node. */
export function checkSegment(
  value: unknown,
): { ok: true; segment: string } | { ok: false; error: string } {
  const segment = typeof value === 'string' ? value.trim() : '';
  if (!isSegment(segment))
    return {
      ok: false,
      error: `A code part is 1 to 12 letters, digits or underscores, and not ${SYSTEM_BIN_SEGMENT}.`,
    };
  return { ok: true, segment };
}

export interface BinTypeInput {
  code: unknown;
  name: unknown;
  role: unknown;
  countsAsAvailable?: unknown;
  allowsReceipt?: unknown;
  allowsPutaway?: unknown;
  allowsPick?: unknown;
  allowsDispatch?: unknown;
  allowsCount?: unknown;
  defaultMixing?: unknown;
}

export interface CheckedBinType {
  code: string;
  name: string;
  role: BinRole;
  countsAsAvailable: boolean;
  allowsReceipt: boolean;
  allowsPutaway: boolean;
  allowsPick: boolean;
  allowsDispatch: boolean;
  allowsCount: boolean;
  defaultMixing: MixingRule;
}

/** Checks a company's own bin type. Anything not given follows the role it is based on. */
export function checkBinType(
  input: BinTypeInput,
): { ok: true; type: CheckedBinType } | { ok: false; error: string } {
  const code = typeof input.code === 'string' ? input.code.trim().toUpperCase() : '';
  if (!/^[A-Z0-9][A-Z0-9_]{0,19}$/.test(code))
    return { ok: false, error: 'The code is 1 to 20 capital letters, digits or underscores.' };
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (name === '' || name.length > 60)
    return { ok: false, error: 'Give the bin type a name of up to 60 characters.' };
  if (!isBinRole(input.role)) return { ok: false, error: 'Choose what the bin type is based on.' };
  const base = BIN_ROLE_DEFAULTS[input.role];
  const flags = [
    'countsAsAvailable',
    'allowsReceipt',
    'allowsPutaway',
    'allowsPick',
    'allowsDispatch',
    'allowsCount',
  ] as const;
  const out: Record<(typeof flags)[number], boolean> = {
    countsAsAvailable: base.countsAsAvailable,
    allowsReceipt: base.allowsReceipt,
    allowsPutaway: base.allowsPutaway,
    allowsPick: base.allowsPick,
    allowsDispatch: base.allowsDispatch,
    allowsCount: base.allowsCount,
  };
  for (const flag of flags) {
    const v = input[flag];
    if (v === undefined) continue;
    if (typeof v !== 'boolean') return { ok: false, error: 'Those options are on or off.' };
    out[flag] = v;
  }
  const defaultMixing =
    input.defaultMixing === undefined ? base.defaultMixing : input.defaultMixing;
  if (!isMixingRule(defaultMixing))
    return { ok: false, error: 'Choose what may be mixed in the bin from the list.' };
  return { ok: true, type: { code, name, role: input.role, ...out, defaultMixing } };
}
