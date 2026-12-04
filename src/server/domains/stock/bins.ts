import { and, asc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import {
  stockBins,
  stockBinTypes,
  stockLocations,
  type StockBinRow,
  type StockBinTypeRow,
  type StockLocationRow,
} from '@/server/db/drizzle/schema';
import {
  BIN_ROLES,
  BIN_ROLE_DEFAULTS,
  SYSTEM_BIN_SEGMENT,
  checkBinSettings,
  checkBinSetup,
  checkBinType,
  checkSegment,
  composePath,
  parsePattern,
  planLayout,
  type BinSettingsInput,
  type CheckedBinSettings,
  type BinSetupInput,
  type BinTypeInput,
  type PlannedBin,
} from '@/lib/bins';
import {
  parseBinImport,
  MAX_BIN_IMPORT_BYTES,
  type ImportBin,
  type ImportProblem,
} from '@/lib/bins-import';
import type { MapBinInput } from '@/lib/bins-map';
import { has } from '@/lib/values';
import type { DecisionLog } from '@/server/kernel/decision-log/service';
import { afterCursor, matching, pageOf, PAGE_SIZE } from '@/server/domains/settings/paging';
import { StockError } from './errors';

type Writer = Pick<DrizzleDb, 'select' | 'insert' | 'update'>;

const isDuplicate = (error: unknown): boolean => {
  for (
    let e: unknown = error, depth = 0;
    typeof e === 'object' && e !== null && depth < 4;
    e = (e as { cause?: unknown }).cause, depth++
  ) {
    if ((e as { code?: unknown }).code === '23505') return true;
  }
  return false;
};

/** The most bins one map draws. */
export const MAP_LIMIT = 600;

export interface MapBin extends MapBinInput {
  blockReason: string | null;
  binTypeName: string | null;
  storageClass: string;
}

/** The most labels one sheet run returns. */
export const LABEL_LIMIT = 600;

/** Rows sent to the database in one statement; keeps a statement under the driver's limit on parameters. */
const CHUNK = 500;
const chunks = <T>(items: T[], size = CHUNK): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
};

export interface BinNodeView {
  id: string;
  parentId: string | null;
  level: number;
  segment: string;
  fullCode: string;
  labelCode: string;
  isLeaf: boolean;
  isActive: boolean;
  isSystem: boolean;
  binTypeId: string | null;
  binTypeName: string | null;
  storageClass: string;
  mixing: string | null;
  ranking: number;
  pickSequence: number | null;
  blockInbound: boolean;
  blockOutbound: boolean;
  blockCount: boolean;
  blockReason: string | null;
  capacityUnits: number | null;
  capacityWeightKg: number | null;
  capacityVolumeM3: number | null;
  capacityPositions: number | null;
  version: number;
  /** Containers only: what sits directly under, and how many bins in all. */
  childCount: number;
  binCount: number;
}

export interface LayoutResult {
  made: number;
  alreadyThere: number;
  bins: number;
}

/**
 * The structure inside a location: its bin types, its levels, and the containers and bins. Nothing here holds stock yet; stock is
 * placed in bins once a location is switched on for bins. Design: docs/architecture/bins-and-putaway.md (B-0).
 */
export class BinService {
  constructor(
    private readonly db: DrizzleDb,
    private readonly decisionLog: DecisionLog,
  ) {}

  // ---- bin types -----------------------------------------------------------------------------------------------------------------

  /** The ten types every company has, made the first time they are needed. */
  async ensureTypes(companyId: string): Promise<StockBinTypeRow[]> {
    const existing = await this.listTypes(companyId, true);
    if (BIN_ROLES.every((role) => existing.some((t) => t.isSystem && t.role === role)))
      return existing;
    await this.db
      .insert(stockBinTypes)
      .values(
        BIN_ROLES.map((role) => ({ companyId, ...BIN_ROLE_DEFAULTS[role], role, isSystem: true })),
      )
      .onConflictDoNothing();
    return await this.listTypes(companyId, true);
  }

  async listTypes(companyId: string, includeStopped = false): Promise<StockBinTypeRow[]> {
    return await this.db
      .select()
      .from(stockBinTypes)
      .where(
        includeStopped
          ? eq(stockBinTypes.companyId, companyId)
          : and(eq(stockBinTypes.companyId, companyId), eq(stockBinTypes.isActive, true)),
      )
      .orderBy(asc(stockBinTypes.isSystem), asc(stockBinTypes.name));
  }

  async createType(companyId: string, input: BinTypeInput): Promise<StockBinTypeRow> {
    const checked = checkBinType(input);
    if (!checked.ok) throw new StockError(checked.error, 'BAD_BIN_TYPE');
    try {
      const [row] = await this.db
        .insert(stockBinTypes)
        .values({ companyId, ...checked.type })
        .returning();
      if (row === undefined) throw new StockError('The bin type could not be saved.', 'NOT_SAVED');
      return row;
    } catch (error) {
      if (isDuplicate(error))
        throw new StockError(
          `A bin type with the code ${checked.type.code} already exists.`,
          'DUPLICATE_CODE',
        );
      throw error;
    }
  }

  /** Stops or restarts a type the company made. The ones made for every company stay. A type in use by a bin cannot be stopped. */
  async setTypeActive(companyId: string, id: string, active: boolean): Promise<void> {
    const [type] = await this.db
      .select()
      .from(stockBinTypes)
      .where(and(eq(stockBinTypes.companyId, companyId), eq(stockBinTypes.id, id)))
      .limit(1);
    if (type === undefined) throw new StockError('That bin type could not be found.', 'NOT_FOUND');
    if (type.isSystem)
      throw new StockError(
        'The bin types that come with the system cannot be stopped.',
        'IS_SYSTEM',
      );
    if (!active) {
      const [used] = await this.db
        .select({ n: sql<number>`count(*)::int` })
        .from(stockBins)
        .where(and(eq(stockBins.binTypeId, id), eq(stockBins.isActive, true)));
      if ((used?.n ?? 0) > 0)
        throw new StockError(
          `${String(used?.n ?? 0)} bin(s) still use this type. Change them first.`,
          'IN_USE',
        );
    }
    await this.db.update(stockBinTypes).set({ isActive: active }).where(eq(stockBinTypes.id, id));
  }

  // ---- a location's setup --------------------------------------------------------------------------------------------------------

  private async location(
    companyId: string,
    id: string,
    w: Writer = this.db,
  ): Promise<StockLocationRow> {
    const [row] = await w
      .select()
      .from(stockLocations)
      .where(and(eq(stockLocations.companyId, companyId), eq(stockLocations.id, id)))
      .limit(1);
    if (row === undefined || row.kind === 'transit')
      throw new StockError('That location could not be found.', 'NOT_FOUND');
    return row;
  }

  /**
   * Names the levels of a location and records its choices about unavailable stock and who picks the bin. The names and the
   * separator cannot change once bins exist (every code is built from them); the two choices can change at any time.
   */
  async saveSetup(
    companyId: string,
    locationId: string,
    input: BinSetupInput,
    actor: string,
  ): Promise<StockLocationRow> {
    const checked = checkBinSetup(input);
    if (!checked.ok) throw new StockError(checked.error, 'BAD_SETUP');
    const { levels, separator, unavailableHandling, picking } = checked.setup;
    const types = await this.ensureTypes(companyId);
    return await this.db.transaction(async (tx) => {
      const [current] = await tx
        .select()
        .from(stockLocations)
        .where(and(eq(stockLocations.companyId, companyId), eq(stockLocations.id, locationId)))
        .for('update')
        .limit(1);
      if (current === undefined || current.kind === 'transit')
        throw new StockError('That location could not be found.', 'NOT_FOUND');
      const sameNames =
        current.binLevels !== null &&
        current.binLevels.length === levels.length &&
        current.binLevels.every((l, i) => l === levels[i]);
      const sameShape = sameNames && current.binCodeSeparator === separator;
      if (!sameShape) {
        const [made] = await tx
          .select({ n: sql<number>`count(*)::int` })
          .from(stockBins)
          .where(and(eq(stockBins.locationId, locationId), eq(stockBins.isSystem, false)));
        if ((made?.n ?? 0) > 0)
          throw new StockError(
            'This location already has bins, and their codes are built from the level names and the separator. Retire the bins first if you need to change them.',
            'HAS_BINS',
          );
      }
      const [row] = await tx
        .update(stockLocations)
        .set({
          binLevels: levels,
          binCodeSeparator: separator,
          binUnavailableHandling: unavailableHandling,
          binPicking: picking,
          updatedAt: sql`now()`,
        })
        .where(eq(stockLocations.id, locationId))
        .returning();
      if (row === undefined) throw new StockError('That location could not be found.', 'NOT_FOUND');
      await this.ensureSystemBin(tx, companyId, locationId, types);
      await this.decisionLog.record(
        {
          companyId,
          subject: { type: 'stock_location', id: locationId },
          action: 'stock.bins.setup_saved',
          actor: { type: 'user', id: actor },
          inputs: { levels, separator },
          outcome: { unavailableHandling, picking },
        },
        tx,
      );
      return row;
    });
  }

  /** The place that holds whatever has no better place, so stock is never "nowhere". One per location, made with the setup. */
  private async ensureSystemBin(
    tx: Writer,
    companyId: string,
    locationId: string,
    types: StockBinTypeRow[],
  ): Promise<void> {
    const type = types.find((t) => t.isSystem && t.role === 'storage');
    if (type === undefined) throw new StockError('The storage bin type is missing.', 'NO_BIN_TYPE');
    await tx
      .insert(stockBins)
      .values({
        companyId,
        locationId,
        level: 1,
        segment: SYSTEM_BIN_SEGMENT,
        fullCode: SYSTEM_BIN_SEGMENT,
        path: SYSTEM_BIN_SEGMENT,
        binTypeId: type.id,
        isLeaf: true,
        isSystem: true,
      })
      .onConflictDoNothing();
  }

  // ---- the layout wizard ---------------------------------------------------------------------------------------------------------

  /** What the wizard would make, without making it: the preview a person accepts. Counts what already exists so nothing is a surprise. */
  async previewLayout(
    companyId: string,
    locationId: string,
    patterns: unknown,
    snake: boolean,
  ): Promise<{ total: number; leaves: number; already: number; sample: string[] }> {
    const { plan } = await this.planFor(companyId, locationId, patterns, snake);
    const existing = await this.existingPaths(this.db, locationId, plan.nodes);
    return {
      total: plan.nodes.length,
      leaves: plan.leafCount,
      already: existing.size,
      sample: plan.nodes
        .filter((n) => n.isLeaf)
        .slice(0, 8)
        .map((n) => n.fullCode),
    };
  }

  private async planFor(
    companyId: string,
    locationId: string,
    patterns: unknown,
    snake: boolean,
  ): Promise<{ location: StockLocationRow; plan: { nodes: PlannedBin[]; leafCount: number } }> {
    const location = await this.location(companyId, locationId);
    if (location.binLevels === null)
      throw new StockError('Name the levels of this location first.', 'NO_LEVELS');
    if (!Array.isArray(patterns) || patterns.length < 1)
      throw new StockError('Fill in at least the first level.', 'BAD_LAYOUT');
    if (patterns.length > location.binLevels.length)
      throw new StockError(
        `This location has ${String(location.binLevels.length)} level(s).`,
        'BAD_LAYOUT',
      );
    const lists: string[][] = [];
    for (const [i, raw] of (patterns as unknown[]).entries()) {
      const parsed = parsePattern(raw);
      if (!parsed.ok)
        throw new StockError(`${location.binLevels[i] ?? 'Level'}: ${parsed.error}`, 'BAD_LAYOUT');
      lists.push(parsed.values);
    }
    const [seq] = await this.db
      .select({ n: sql<number>`coalesce(max(${stockBins.pickSequence}), 0)::int` })
      .from(stockBins)
      .where(eq(stockBins.locationId, locationId));
    const planned = planLayout(lists, location.binCodeSeparator, {
      snake,
      firstSequence: (seq?.n ?? 0) + 1,
    });
    if (!planned.ok) throw new StockError(planned.error, 'BAD_LAYOUT');
    return { location, plan: planned.plan };
  }

  private async existingPaths(
    w: Writer,
    locationId: string,
    nodes: PlannedBin[],
  ): Promise<Map<string, StockBinRow>> {
    const found = new Map<string, StockBinRow>();
    // Looked up by code, because the unique index on (location, lower(code)) answers that without reading the table.
    for (const part of chunks(
      nodes.map((n) => n.fullCode.toLowerCase()),
      2000,
    )) {
      const rows = await w
        .select()
        .from(stockBins)
        .where(
          and(
            eq(stockBins.locationId, locationId),
            inArray(sql`lower(${stockBins.fullCode})`, part),
          ),
        );
      for (const r of rows) found.set(r.path.toLowerCase(), r);
    }
    return found;
  }

  /**
   * Makes the containers and bins of a pattern in one transaction. What already exists is kept as it is, so running the same pattern
   * twice makes nothing new. A place that is a bin in one and a container in the other is refused, not guessed at.
   */
  async createLayout(
    companyId: string,
    locationId: string,
    input: { patterns: unknown; binTypeId: unknown; storageClass?: unknown; snake?: unknown },
    actor: string,
  ): Promise<LayoutResult> {
    const settings = checkBinSettings({ storageClass: input.storageClass });
    if (!settings.ok) throw new StockError(settings.error, 'BAD_LAYOUT');
    if (typeof input.binTypeId !== 'string')
      throw new StockError('Choose the bin type for the bins.', 'BAD_LAYOUT');
    const [type] = await this.db
      .select()
      .from(stockBinTypes)
      .where(
        and(
          eq(stockBinTypes.companyId, companyId),
          eq(stockBinTypes.id, input.binTypeId),
          eq(stockBinTypes.isActive, true),
        ),
      )
      .limit(1);
    if (type === undefined) throw new StockError('That bin type could not be found.', 'NOT_FOUND');
    const { plan } = await this.planFor(
      companyId,
      locationId,
      input.patterns,
      input.snake === true,
    );

    const leaf = { binTypeId: type.id, settings: settings.settings };
    return await this.db.transaction(async (tx) => {
      const { made, alreadyThere } = await this.insertNodes(
        tx,
        companyId,
        locationId,
        plan.nodes,
        () => leaf,
      );
      await this.decisionLog.record(
        {
          companyId,
          subject: { type: 'stock_location', id: locationId },
          action: 'stock.bins.layout_made',
          actor: { type: 'user', id: actor },
          inputs: { patterns: input.patterns },
          outcome: { binsMade: made, binsAlreadyThere: alreadyThere },
        },
        tx,
      );
      return { made, alreadyThere, bins: plan.leafCount };
    });
  }

  /**
   * Makes the containers and bins of a plan, parents first, a level at a time. What already exists is kept as it is. A place that is
   * a bin in one and a container in the other is refused, and so is a retired place the plan needs. The location is locked first so
   * two people laying out the same place take turns.
   */
  private async insertNodes(
    tx: Writer,
    companyId: string,
    locationId: string,
    nodes: PlannedBin[],
    leafOf: (node: PlannedBin) => { binTypeId: string; settings: CheckedBinSettings },
  ): Promise<{ made: number; alreadyThere: number }> {
    await tx
      .select({ id: stockLocations.id })
      .from(stockLocations)
      .where(eq(stockLocations.id, locationId))
      .for('update');
    const existing = await this.existingPaths(tx, locationId, nodes);
    const ids = new Map<string, string>();
    let made = 0;
    let alreadyThere = 0;
    const byLevel = new Map<number, PlannedBin[]>();
    for (const n of nodes) byLevel.set(n.level, [...(byLevel.get(n.level) ?? []), n]);
    for (const level of [...byLevel.keys()].sort((a, b) => a - b)) {
      const fresh: PlannedBin[] = [];
      for (const node of byLevel.get(level) ?? []) {
        const there = existing.get(node.path.toLowerCase());
        if (there === undefined) {
          fresh.push(node);
          continue;
        }
        if (there.isLeaf !== node.isLeaf) {
          throw new StockError(
            `${there.fullCode} is already ${there.isLeaf ? 'a bin' : 'a container'} here, and this makes it ${node.isLeaf ? 'a bin' : 'a container'}.`,
            'KIND_CLASH',
          );
        }
        if (!there.isActive)
          throw new StockError(
            `${there.fullCode} was retired. Bring it back first, or choose another code.`,
            'RETIRED',
          );
        ids.set(node.path.toLowerCase(), there.id);
        if (node.isLeaf) alreadyThere += 1;
      }
      for (const part of chunks(fresh)) {
        const rows = await tx
          .insert(stockBins)
          .values(
            part.map((node) => {
              const own = node.isLeaf ? leafOf(node) : null;
              return {
                companyId,
                locationId,
                parentId:
                  node.level === 1
                    ? null
                    : (ids.get(composePath(node.segments.slice(0, -1)).toLowerCase()) ?? null),
                level: node.level,
                segment: node.segments.at(-1) ?? '',
                fullCode: node.fullCode,
                path: node.path,
                binTypeId: own?.binTypeId ?? null,
                isLeaf: node.isLeaf,
                pickSequence: node.pickSequence,
                storageClass: own?.settings.storageClass ?? 'ambient',
                mixing: own?.settings.mixing ?? null,
                ranking: own?.settings.ranking ?? 50,
                capacityUnits: own?.settings.capacityUnits ?? null,
                capacityWeightKg: own?.settings.capacityWeightKg ?? null,
                capacityVolumeM3: own?.settings.capacityVolumeM3 ?? null,
                capacityPositions: own?.settings.capacityPositions ?? null,
              };
            }),
          )
          .returning({ id: stockBins.id, path: stockBins.path });
        for (const r of rows) ids.set(r.path.toLowerCase(), r.id);
        made += part.filter((n) => n.isLeaf).length;
      }
    }
    return { made, alreadyThere };
  }

  // ---- importing a file of bins ---------------------------------------------------------------------------------------------------

  private async readImport(companyId: string, locationId: string, text: unknown) {
    if (typeof text !== 'string' || text.trim() === '')
      throw new StockError('Choose a file to import.', 'BAD_IMPORT');
    if (text.length > MAX_BIN_IMPORT_BYTES)
      throw new StockError(
        'That file is too large. Split it and import the parts one at a time.',
        'BAD_IMPORT',
      );
    const location = await this.location(companyId, locationId);
    if (location.binLevels === null)
      throw new StockError('Name the levels of this location first.', 'NO_LEVELS');
    const types = await this.listTypes(companyId);
    const parsed = parseBinImport(text, {
      levelCount: location.binLevels.length,
      separator: location.binCodeSeparator,
      typeCodes: new Set(types.map((t) => t.code.toUpperCase())),
    });
    return { location, types, parsed };
  }

  /** Checks a file and says what importing it would do, or what is wrong with it and on which line. Nothing is stored. */
  async previewImport(
    companyId: string,
    locationId: string,
    text: unknown,
  ): Promise<
    | { ok: true; bins: number; containers: number; already: number; sample: string[] }
    | { ok: false; problems: ImportProblem[]; problemCount: number }
  > {
    const { location, parsed } = await this.readImport(companyId, locationId, text);
    if (!parsed.ok) return parsed;
    const nodes = importNodes(parsed.bins, location.binCodeSeparator, 1);
    const existing = await this.existingPaths(this.db, locationId, nodes);
    return {
      ok: true,
      bins: parsed.bins.length,
      containers: nodes.filter((n) => !n.isLeaf && !existing.has(n.path.toLowerCase())).length,
      already: nodes.filter((n) => n.isLeaf && existing.has(n.path.toLowerCase())).length,
      sample: parsed.bins.slice(0, 8).map((b) => b.fullCode),
    };
  }

  /**
   * Makes the bins of a file in one transaction, the same way the layout wizard does. The file is read again here, so what the
   * person saw in the preview is not trusted. A bin that already exists is left as it is; a line with no type gets the type chosen
   * for the import.
   */
  async importBins(
    companyId: string,
    locationId: string,
    input: { text: unknown; defaultBinTypeId: unknown },
    actor: string,
  ): Promise<LayoutResult> {
    const { location, types, parsed } = await this.readImport(companyId, locationId, input.text);
    if (!parsed.ok)
      throw new StockError(
        `The file has ${String(parsed.problemCount)} problem${parsed.problemCount === 1 ? '' : 's'}. Check it again first.`,
        'BAD_IMPORT',
      );
    const fallback = types.find((t) => t.id === input.defaultBinTypeId);
    if (fallback === undefined)
      throw new StockError('Choose the bin type for lines that have none.', 'NOT_FOUND');
    const byCode = new Map(types.map((t) => [t.code.toUpperCase(), t.id]));
    const byPath = new Map(parsed.bins.map((b) => [b.path.toLowerCase(), b]));
    const [seq] = await this.db
      .select({ n: sql<number>`coalesce(max(${stockBins.pickSequence}), 0)::int` })
      .from(stockBins)
      .where(eq(stockBins.locationId, locationId));
    const nodes = importNodes(parsed.bins, location.binCodeSeparator, (seq?.n ?? 0) + 1);
    return await this.db.transaction(async (tx) => {
      const { made, alreadyThere } = await this.insertNodes(
        tx,
        companyId,
        locationId,
        nodes,
        (node) => {
          const bin = byPath.get(node.path.toLowerCase());
          const own =
            bin?.typeCode === null || bin === undefined ? undefined : byCode.get(bin.typeCode);
          return { binTypeId: own ?? fallback.id, settings: bin?.settings ?? checkedDefaults() };
        },
      );
      await this.decisionLog.record(
        {
          companyId,
          subject: { type: 'stock_location', id: locationId },
          action: 'stock.bins.imported',
          actor: { type: 'user', id: actor },
          outcome: { binsMade: made, binsAlreadyThere: alreadyThere, lines: parsed.bins.length },
        },
        tx,
      );
      return { made, alreadyThere, bins: parsed.bins.length };
    });
  }

  // ---- reading the layout --------------------------------------------------------------------------------------------------------

  /** The system bin and top-level containers, or what sits directly under one container. With text, bins whose code or label matches, anywhere in the location. */
  async page(
    companyId: string,
    locationId: string,
    input: {
      parentId?: string | null;
      query?: string;
      cursor?: string | null;
      showRetired?: boolean;
    },
  ): Promise<{ rows: BinNodeView[]; nextCursor: string | null }> {
    const query = (input.query ?? '').trim().slice(0, 60);
    const under = has(input.parentId)
      ? eq(stockBins.parentId, input.parentId)
      : sql`${stockBins.parentId} IS NULL`;
    const conditions: (SQL | undefined)[] = [
      eq(stockBins.companyId, companyId),
      eq(stockBins.locationId, locationId),
      input.showRetired === true ? undefined : eq(stockBins.isActive, true),
      query === '' ? under : eq(stockBins.isLeaf, true),
      matching(query, [stockBins.fullCode, stockBins.labelCode]),
      afterCursor(input.cursor, stockBins.fullCode, stockBins.id),
    ];
    const rows = await this.db
      .select({ b: stockBins, typeName: stockBinTypes.name })
      .from(stockBins)
      .leftJoin(stockBinTypes, eq(stockBinTypes.id, stockBins.binTypeId))
      .where(and(...conditions))
      .orderBy(asc(stockBins.fullCode), asc(stockBins.id))
      .limit(PAGE_SIZE + 1);
    const page = pageOf(rows, PAGE_SIZE, (r) => ({ k: r.b.fullCode, id: r.b.id }));
    const containers = page.rows.filter((r) => !r.b.isLeaf);
    const counts = new Map<string, { children: number; bins: number }>();
    if (containers.length > 0) {
      // One query for the whole page: direct children, and every bin below, by the path prefix index.
      const found = await this.db.execute<{ id: string; children: number; bins: number }>(sql`
        SELECT p.id,
               count(c.id) FILTER (WHERE c.parent_id = p.id AND c.is_active)::int AS children,
               count(c.id) FILTER (WHERE c.is_leaf AND c.is_active)::int AS bins
        FROM stock_bins p
        LEFT JOIN stock_bins c ON c.location_id = p.location_id AND c.path >= p.path || '/' AND c.path < p.path || '0'
        WHERE p.id IN (${sql.join(
          containers.map((r) => sql`${r.b.id}::uuid`),
          sql`, `,
        )})
        GROUP BY p.id`);
      for (const r of found) counts.set(r.id, { children: r.children, bins: r.bins });
    }
    return {
      rows: page.rows.map(({ b, typeName }) => ({
        id: b.id,
        parentId: b.parentId,
        level: b.level,
        segment: b.segment,
        fullCode: b.fullCode,
        labelCode: b.labelCode,
        isLeaf: b.isLeaf,
        isActive: b.isActive,
        isSystem: b.isSystem,
        binTypeId: b.binTypeId,
        binTypeName: typeName,
        storageClass: b.storageClass,
        mixing: b.mixing,
        ranking: b.ranking,
        pickSequence: b.pickSequence,
        blockInbound: b.blockInbound,
        blockOutbound: b.blockOutbound,
        blockCount: b.blockCount,
        blockReason: b.blockReason,
        capacityUnits: b.capacityUnits,
        capacityWeightKg: b.capacityWeightKg,
        capacityVolumeM3: b.capacityVolumeM3,
        capacityPositions: b.capacityPositions,
        version: b.version,
        childCount: counts.get(b.id)?.children ?? 0,
        binCount: counts.get(b.id)?.bins ?? 0,
      })),
      nextCursor: page.nextCursor,
    };
  }

  /** The containers above a node, outermost first, for the trail at the top of the screen. */
  async trail(
    companyId: string,
    locationId: string,
    nodeId: string,
  ): Promise<{ id: string; fullCode: string; segment: string }[]> {
    const [node] = await this.db
      .select()
      .from(stockBins)
      .where(
        and(
          eq(stockBins.companyId, companyId),
          eq(stockBins.locationId, locationId),
          eq(stockBins.id, nodeId),
        ),
      )
      .limit(1);
    if (node === undefined) throw new StockError('That place could not be found.', 'NOT_FOUND');
    const parts = node.path.split('/');
    const paths = parts.map((_, i) => parts.slice(0, i + 1).join('/'));
    const rows = await this.db
      .select({
        id: stockBins.id,
        fullCode: stockBins.fullCode,
        segment: stockBins.segment,
        path: stockBins.path,
      })
      .from(stockBins)
      .where(and(eq(stockBins.locationId, locationId), inArray(stockBins.path, paths)));
    return paths.flatMap((p) =>
      rows
        .filter((r) => r.path === p)
        .map(({ id, fullCode, segment }) => ({ id, fullCode, segment })),
    );
  }

  async totals(
    companyId: string,
    locationId: string,
  ): Promise<{ bins: number; containers: number; retired: number }> {
    const [r] = await this.db
      .select({
        bins: sql<number>`count(*) FILTER (WHERE ${stockBins.isLeaf} AND ${stockBins.isActive} AND NOT ${stockBins.isSystem})::int`,
        containers: sql<number>`count(*) FILTER (WHERE NOT ${stockBins.isLeaf} AND ${stockBins.isActive})::int`,
        retired: sql<number>`count(*) FILTER (WHERE NOT ${stockBins.isActive})::int`,
      })
      .from(stockBins)
      .where(and(eq(stockBins.companyId, companyId), eq(stockBins.locationId, locationId)));
    return { bins: r?.bins ?? 0, containers: r?.containers ?? 0, retired: r?.retired ?? 0 };
  }

  // ---- labels ----------------------------------------------------------------------------------------------------------------

  /**
   * The bins to put labels on: every active bin in the location, or under one container, in walking order. At most `limit` are
   * returned, and `more` says whether there were others, so a very large layout is printed in parts.
   */
  async labels(
    companyId: string,
    locationId: string,
    underId: string | null,
    limit = LABEL_LIMIT,
  ): Promise<{
    labels: { id: string; fullCode: string; labelCode: string }[];
    more: boolean;
    scope: string | null;
  }> {
    const conditions: (SQL | undefined)[] = [
      eq(stockBins.companyId, companyId),
      eq(stockBins.locationId, locationId),
      eq(stockBins.isLeaf, true),
      eq(stockBins.isActive, true),
      eq(stockBins.isSystem, false),
    ];
    let scope: string | null = null;
    if (underId !== null) {
      const node = await this.node(this.db, companyId, underId);
      if (node.locationId !== locationId)
        throw new StockError('That place could not be found.', 'NOT_FOUND');
      scope = node.fullCode;
      conditions.push(
        sql`(${stockBins.path} = ${node.path} OR (${stockBins.path} >= ${`${node.path}/`} AND ${stockBins.path} < ${`${node.path}0`}))`,
      );
    }
    const rows = await this.db
      .select({ id: stockBins.id, fullCode: stockBins.fullCode, labelCode: stockBins.labelCode })
      .from(stockBins)
      .where(and(...conditions))
      .orderBy(asc(stockBins.pickSequence), asc(stockBins.fullCode))
      .limit(limit + 1);
    return { labels: rows.slice(0, limit), more: rows.length > limit, scope };
  }

  // ---- the map ---------------------------------------------------------------------------------------------------------------

  /**
   * The bins to draw on the map: every bin in the location, or under one container, in walking order, retired ones included so the
   * map shows the holes. At most `limit` come back, and `more` says whether there were others.
   */
  async map(
    companyId: string,
    locationId: string,
    underId: string | null,
    limit = MAP_LIMIT,
  ): Promise<{ bins: MapBin[]; more: boolean; scope: string | null }> {
    const conditions: (SQL | undefined)[] = [
      eq(stockBins.companyId, companyId),
      eq(stockBins.locationId, locationId),
      eq(stockBins.isLeaf, true),
      eq(stockBins.isSystem, false),
    ];
    let scope: string | null = null;
    if (underId !== null) {
      const node = await this.node(this.db, companyId, underId);
      if (node.locationId !== locationId)
        throw new StockError('That place could not be found.', 'NOT_FOUND');
      scope = node.fullCode;
      conditions.push(
        sql`(${stockBins.path} = ${node.path} OR (${stockBins.path} >= ${`${node.path}/`} AND ${stockBins.path} < ${`${node.path}0`}))`,
      );
    }
    const rows = await this.db
      .select({ b: stockBins, typeName: stockBinTypes.name })
      .from(stockBins)
      .leftJoin(stockBinTypes, eq(stockBinTypes.id, stockBins.binTypeId))
      .where(and(...conditions))
      .orderBy(asc(stockBins.pickSequence), asc(stockBins.fullCode))
      .limit(limit + 1);
    return {
      bins: rows.slice(0, limit).map(({ b, typeName }) => ({
        id: b.id,
        fullCode: b.fullCode,
        path: b.path,
        isActive: b.isActive,
        blockInbound: b.blockInbound,
        blockOutbound: b.blockOutbound,
        blockCount: b.blockCount,
        blockReason: b.blockReason,
        capacityWeightKg: b.capacityWeightKg,
        capacityVolumeM3: b.capacityVolumeM3,
        capacityPositions: b.capacityPositions,
        usedWeightKg: b.usedWeightKg,
        usedVolumeM3: b.usedVolumeM3,
        usedPositions: b.usedPositions,
        binTypeName: typeName,
        storageClass: b.storageClass,
      })),
      more: rows.length > limit,
      scope,
    };
  }

  // ---- changing one place --------------------------------------------------------------------------------------------------------

  private async node(tx: Writer, companyId: string, id: string): Promise<StockBinRow> {
    const [row] = await tx
      .select()
      .from(stockBins)
      .where(and(eq(stockBins.companyId, companyId), eq(stockBins.id, id)))
      .limit(1);
    if (row === undefined) throw new StockError('That place could not be found.', 'NOT_FOUND');
    return row;
  }

  /**
   * Changes the settings of one bin. `version` is the one the person saw: if someone else saved first, nothing is overwritten.
   * Blocking a bin needs a reason; the system bin cannot be changed.
   */
  async updateBin(
    companyId: string,
    id: string,
    version: unknown,
    input: BinSettingsInput & {
      blockInbound?: unknown;
      blockOutbound?: unknown;
      blockCount?: unknown;
      blockReason?: unknown;
    },
  ): Promise<void> {
    const current = await this.node(this.db, companyId, id);
    if (current.isSystem)
      throw new StockError(
        'The unassigned bin is made by the system and cannot be changed.',
        'IS_SYSTEM',
      );
    if (!current.isLeaf)
      throw new StockError(
        'Only a bin has these settings; a container only groups the bins under it.',
        'NOT_A_BIN',
      );
    if (typeof version !== 'number' || !Number.isInteger(version))
      throw new StockError('Reload the page and try again.', 'STALE');
    const checked = checkBinSettings(input);
    if (!checked.ok) throw new StockError(checked.error, 'BAD_BIN');
    const s = checked.settings;
    const flags = [input.blockInbound, input.blockOutbound, input.blockCount];
    if (flags.some((f) => typeof f !== 'boolean'))
      throw new StockError('Say which movements are blocked.', 'BAD_BIN');
    const [blockInbound, blockOutbound, blockCount] = flags as boolean[];
    const blocked = blockInbound === true || blockOutbound === true || blockCount === true;
    const reason =
      typeof input.blockReason === 'string' ? input.blockReason.trim().slice(0, 200) : '';
    if (blocked && reason === '')
      throw new StockError(
        'Say why the bin is blocked, so the next person knows.',
        'REASON_NEEDED',
      );
    let binTypeId = current.binTypeId;
    if (input.binTypeId !== undefined && input.binTypeId !== current.binTypeId) {
      if (typeof input.binTypeId !== 'string')
        throw new StockError('Choose a bin type.', 'BAD_BIN');
      const [type] = await this.db
        .select({ id: stockBinTypes.id })
        .from(stockBinTypes)
        .where(
          and(
            eq(stockBinTypes.companyId, companyId),
            eq(stockBinTypes.id, input.binTypeId),
            eq(stockBinTypes.isActive, true),
          ),
        )
        .limit(1);
      if (type === undefined)
        throw new StockError('That bin type could not be found.', 'NOT_FOUND');
      binTypeId = type.id;
    }
    const done = await this.db
      .update(stockBins)
      .set({
        binTypeId,
        storageClass: s.storageClass,
        mixing: s.mixing,
        ranking: s.ranking,
        pickSequence: s.pickSequence ?? current.pickSequence,
        capacityUnits: s.capacityUnits,
        capacityWeightKg: s.capacityWeightKg,
        capacityVolumeM3: s.capacityVolumeM3,
        capacityPositions: s.capacityPositions,
        blockInbound,
        blockOutbound,
        blockCount,
        blockReason: blocked ? reason : null,
        version: sql`${stockBins.version} + 1`,
        updatedAt: sql`now()`,
      })
      .where(
        and(
          eq(stockBins.id, id),
          eq(stockBins.companyId, companyId),
          eq(stockBins.version, version),
        ),
      )
      .returning({ id: stockBins.id });
    if (done.length === 0)
      throw new StockError(
        'Someone else changed this bin while you were editing. Reload the page to see their change.',
        'STALE',
      );
  }

  /**
   * Gives one container or bin a new code part and rewrites the codes and paths of everything under it, in one step. Labels, ids and
   * history do not change. Refused if any new code is already taken.
   */
  async renameNode(
    companyId: string,
    id: string,
    segmentInput: unknown,
    actor: string,
  ): Promise<{ renamed: number }> {
    const checked = checkSegment(segmentInput);
    if (!checked.ok) throw new StockError(checked.error, 'BAD_CODE');
    try {
      return await this.db.transaction(async (tx) => {
        const node = await this.node(tx, companyId, id);
        if (node.isSystem)
          throw new StockError(
            'The unassigned bin is made by the system and cannot be renamed.',
            'IS_SYSTEM',
          );
        const [loc] = await tx
          .select({ sep: stockLocations.binCodeSeparator })
          .from(stockLocations)
          .where(eq(stockLocations.id, node.locationId))
          .for('update')
          .limit(1);
        const sep = loc?.sep ?? '-';
        const oldPath = node.path;
        const parts = oldPath.split('/');
        parts[parts.length - 1] = checked.segment;
        const newPath = parts.join('/');
        if (newPath === oldPath) return { renamed: 0 };
        // The node and everything under it: its own path, or the path followed by a slash.
        const under = sql`(${stockBins.path} = ${oldPath} OR (${stockBins.path} >= ${`${oldPath}/`} AND ${stockBins.path} < ${`${oldPath}0`}))`;
        const cut = oldPath.length + 1;
        const rows = await tx
          .update(stockBins)
          .set({
            path: sql`${newPath} || substr(${stockBins.path}, ${cut})`,
            fullCode: sql`replace(${newPath} || substr(${stockBins.path}, ${cut}), '/', ${sep})`,
            segment: sql`CASE WHEN ${stockBins.id} = ${id} THEN ${checked.segment} ELSE ${stockBins.segment} END`,
            version: sql`${stockBins.version} + 1`,
            updatedAt: sql`now()`,
          })
          .where(and(eq(stockBins.locationId, node.locationId), under))
          .returning({ id: stockBins.id });
        await this.decisionLog.record(
          {
            companyId,
            subject: { type: 'stock_location', id: node.locationId },
            action: 'stock.bins.renamed',
            actor: { type: 'user', id: actor },
            inputs: { from: oldPath, to: newPath },
            outcome: { places: rows.length },
          },
          tx,
        );
        return { renamed: rows.length };
      });
    } catch (error) {
      if (isDuplicate(error))
        throw new StockError(
          'One of the new codes is already used by another place in this location.',
          'DUPLICATE_CODE',
        );
      throw error;
    }
  }

  /**
   * Takes a container or bin, and everything under it, out of use. History and labels stay. Needs a reason. Stock is refused here once
   * bins can hold it (the check is the same query, and arrives with the stock tables).
   */
  async retire(
    companyId: string,
    id: string,
    reasonInput: unknown,
    actor: string,
  ): Promise<{ retired: number }> {
    const reason = typeof reasonInput === 'string' ? reasonInput.trim().slice(0, 200) : '';
    if (reason === '') throw new StockError('Say why it is being retired.', 'REASON_NEEDED');
    return await this.db.transaction(async (tx) => {
      const node = await this.node(tx, companyId, id);
      if (node.isSystem) throw new StockError('The unassigned bin cannot be retired.', 'IS_SYSTEM');
      const [held] = await tx.execute<{ n: number }>(sql`
        SELECT count(*)::int AS n FROM stock_bin_balances sb JOIN stock_bins b ON b.id = sb.bin_id
        WHERE b.location_id = ${node.locationId}::uuid AND sb.on_hand <> 0
          AND (b.path = ${node.path} OR (b.path >= ${`${node.path}/`} AND b.path < ${`${node.path}0`}))`);
      if ((held?.n ?? 0) > 0) {
        throw new StockError(
          `${String(held?.n ?? 0)} line${held?.n === 1 ? '' : 's'} of stock ${held?.n === 1 ? 'is' : 'are'} still in it. Move the stock out first.`,
          'HAS_STOCK',
        );
      }
      const under = sql`(${stockBins.path} = ${node.path} OR (${stockBins.path} >= ${`${node.path}/`} AND ${stockBins.path} < ${`${node.path}0`}))`;
      const rows = await tx
        .update(stockBins)
        .set({
          isActive: false,
          retiredAt: sql`now()`,
          retiredReason: reason,
          version: sql`${stockBins.version} + 1`,
          updatedAt: sql`now()`,
        })
        .where(and(eq(stockBins.locationId, node.locationId), eq(stockBins.isActive, true), under))
        .returning({ id: stockBins.id });
      await this.decisionLog.record(
        {
          companyId,
          subject: { type: 'stock_location', id: node.locationId },
          action: 'stock.bins.retired',
          actor: { type: 'user', id: actor },
          reason: { text: reason },
          inputs: { path: node.path },
          outcome: { places: rows.length },
        },
        tx,
      );
      return { retired: rows.length };
    });
  }

  /** Brings a retired place, and what was retired with it, back. Refused while the container above it is retired. */
  async restore(companyId: string, id: string, actor: string): Promise<{ restored: number }> {
    return await this.db.transaction(async (tx) => {
      const node = await this.node(tx, companyId, id);
      if (node.isActive) return { restored: 0 };
      if (node.parentId !== null) {
        const parent = await this.node(tx, companyId, node.parentId);
        if (!parent.isActive)
          throw new StockError(
            `${parent.fullCode} is retired. Bring it back first.`,
            'PARENT_RETIRED',
          );
      }
      const under = sql`(${stockBins.path} = ${node.path} OR (${stockBins.path} >= ${`${node.path}/`} AND ${stockBins.path} < ${`${node.path}0`}))`;
      const rows = await tx
        .update(stockBins)
        .set({
          isActive: true,
          retiredAt: null,
          retiredReason: null,
          version: sql`${stockBins.version} + 1`,
          updatedAt: sql`now()`,
        })
        .where(and(eq(stockBins.locationId, node.locationId), eq(stockBins.isActive, false), under))
        .returning({ id: stockBins.id });
      await this.decisionLog.record(
        {
          companyId,
          subject: { type: 'stock_location', id: node.locationId },
          action: 'stock.bins.restored',
          actor: { type: 'user', id: actor },
          inputs: { path: node.path },
          outcome: { places: rows.length },
        },
        tx,
      );
      return { restored: rows.length };
    });
  }
}

const checkedDefaults = (): CheckedBinSettings => {
  const r = checkBinSettings({});
  if (!r.ok) throw new StockError(r.error, 'BAD_BIN');
  return r.settings;
};

/** Every container and bin a list of imported bins needs, parents before children, bins numbered in file order. */
function importNodes(bins: ImportBin[], separator: string, firstSequence: number): PlannedBin[] {
  const nodes = new Map<string, PlannedBin>();
  let sequence = firstSequence;
  for (const bin of bins) {
    for (let n = 1; n < bin.segments.length; n += 1) {
      const segments = bin.segments.slice(0, n);
      const path = composePath(segments);
      if (!nodes.has(path.toLowerCase())) {
        nodes.set(path.toLowerCase(), {
          level: n,
          segments,
          fullCode: segments.join(separator),
          path,
          isLeaf: false,
          pickSequence: null,
        });
      }
    }
    nodes.set(bin.path.toLowerCase(), {
      level: bin.segments.length,
      segments: bin.segments,
      fullCode: bin.fullCode,
      path: bin.path,
      isLeaf: true,
      pickSequence: sequence,
    });
    sequence += 1;
  }
  return [...nodes.values()];
}
