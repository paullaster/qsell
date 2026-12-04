'use server';

import { and, asc, eq, ne } from 'drizzle-orm';
import { drizzleDb } from '@/server/db/drizzle/client';
import { stockLocations } from '@/server/db/drizzle/schema';
import { getContainer } from '@/server/di/container';
import { has } from '@/lib/values';
import { idOf, objectOf, runStock } from './action-support';
import type { BinNodeView } from './bins';

const PATHS = ['/admin/inventory/bins'];

export interface BinLocationView {
  id: string;
  code: string;
  name: string;
  isActive: boolean;
  levels: string[] | null;
  separator: string;
  mode: string;
  unavailableHandling: string;
  picking: string;
}

export interface BinTypeView {
  id: string;
  code: string;
  name: string;
  role: string;
  countsAsAvailable: boolean;
  allowsReceipt: boolean;
  allowsPutaway: boolean;
  allowsPick: boolean;
  allowsDispatch: boolean;
  allowsCount: boolean;
  defaultMixing: string;
  isSystem: boolean;
  isActive: boolean;
}

/** The places that can have bins, with how each is set up. A company has few locations, so this is one short list, not a paged one. */
export async function binLocationsAction() {
  return await runStock('stock:bins_view', async (ctx) => {
    await getContainer().stockLocations.ensureDefault(ctx.companyId);
    const rows = await drizzleDb
      .select()
      .from(stockLocations)
      .where(and(eq(stockLocations.companyId, ctx.companyId), ne(stockLocations.kind, 'transit')))
      .orderBy(asc(stockLocations.code));
    const list: BinLocationView[] = rows.map((l) => ({
      id: l.id,
      code: l.code,
      name: l.name,
      isActive: l.isActive,
      levels: l.binLevels,
      separator: l.binCodeSeparator,
      mode: l.binMode,
      unavailableHandling: l.binUnavailableHandling,
      picking: l.binPicking,
    }));
    return { locations: list };
  });
}

export async function binTypesAction() {
  return await runStock('stock:bins_view', async (ctx) => {
    const rows = await getContainer().stockBins.ensureTypes(ctx.companyId);
    const types: BinTypeView[] = rows.map((t) => ({
      id: t.id,
      code: t.code,
      name: t.name,
      role: t.role,
      countsAsAvailable: t.countsAsAvailable,
      allowsReceipt: t.allowsReceipt,
      allowsPutaway: t.allowsPutaway,
      allowsPick: t.allowsPick,
      allowsDispatch: t.allowsDispatch,
      allowsCount: t.allowsCount,
      defaultMixing: t.defaultMixing,
      isSystem: t.isSystem,
      isActive: t.isActive,
    }));
    return { types };
  });
}

export async function createBinTypeAction(input: unknown) {
  return await runStock(
    'stock:bins_manage',
    async (ctx) => {
      const i = objectOf(input);
      const made = await getContainer().stockBins.createType(ctx.companyId, {
        code: i.code,
        name: i.name,
        role: i.role,
        countsAsAvailable: i.countsAsAvailable,
        allowsReceipt: i.allowsReceipt,
        allowsPutaway: i.allowsPutaway,
        allowsPick: i.allowsPick,
        allowsDispatch: i.allowsDispatch,
        allowsCount: i.allowsCount,
        defaultMixing: i.defaultMixing,
      });
      return { id: made.id, code: made.code };
    },
    PATHS,
  );
}

export async function setBinTypeActiveAction(id: unknown, active: unknown) {
  return await runStock(
    'stock:bins_manage',
    async (ctx) => {
      await getContainer().stockBins.setTypeActive(
        ctx.companyId,
        idOf(id, 'bin type'),
        active === true,
      );
      return { active: active === true };
    },
    PATHS,
  );
}

export async function saveBinSetupAction(locationId: unknown, input: unknown) {
  return await runStock(
    'stock:bins_manage',
    async (ctx) => {
      const i = objectOf(input);
      const row = await getContainer().stockBins.saveSetup(
        ctx.companyId,
        idOf(locationId, 'location'),
        {
          levels: i.levels,
          separator: i.separator,
          unavailableHandling: i.unavailableHandling,
          picking: i.picking,
        },
        ctx.userId,
      );
      return { id: row.id };
    },
    PATHS,
  );
}

export async function previewBinLayoutAction(locationId: unknown, input: unknown) {
  return await runStock('stock:bins_manage', async (ctx) => {
    const i = objectOf(input);
    return await getContainer().stockBins.previewLayout(
      ctx.companyId,
      idOf(locationId, 'location'),
      i.patterns,
      i.snake === true,
    );
  });
}

/** Checks a file of bins and says what importing it would do, or what is wrong with it and on which line. Nothing is stored. */
export async function previewBinImportAction(locationId: unknown, text: unknown) {
  return await runStock(
    'stock:bins_manage',
    async (ctx) =>
      await getContainer().stockBins.previewImport(
        ctx.companyId,
        idOf(locationId, 'location'),
        text,
      ),
  );
}

export async function importBinsAction(locationId: unknown, input: unknown) {
  return await runStock(
    'stock:bins_manage',
    async (ctx) => {
      const i = objectOf(input);
      return await getContainer().stockBins.importBins(
        ctx.companyId,
        idOf(locationId, 'location'),
        { text: i.text, defaultBinTypeId: i.binTypeId },
        ctx.userId,
      );
    },
    PATHS,
  );
}

export async function createBinLayoutAction(locationId: unknown, input: unknown) {
  return await runStock(
    'stock:bins_manage',
    async (ctx) => {
      const i = objectOf(input);
      return await getContainer().stockBins.createLayout(
        ctx.companyId,
        idOf(locationId, 'location'),
        {
          patterns: i.patterns,
          binTypeId: i.binTypeId,
          storageClass: i.storageClass,
          snake: i.snake,
        },
        ctx.userId,
      );
    },
    PATHS,
  );
}

/** One page of the layout of a location: what sits under a container (or at the top), or the bins matching what was typed. */
export async function binsPageAction(locationId: unknown, input: unknown) {
  return await runStock('stock:bins_view', async (ctx) => {
    const i = objectOf(input);
    const location = idOf(locationId, 'location');
    const bins = getContainer().stockBins;
    const parentId =
      typeof i.parentId === 'string' && has(i.parentId) ? idOf(i.parentId, 'place') : null;
    const page = await bins.page(ctx.companyId, location, {
      parentId,
      query: typeof i.query === 'string' ? i.query : '',
      cursor: typeof i.cursor === 'string' ? i.cursor : null,
      showRetired: i.showRetired === true,
    });
    const [trail, totals] = await Promise.all([
      parentId === null ? Promise.resolve([]) : bins.trail(ctx.companyId, location, parentId),
      bins.totals(ctx.companyId, location),
    ]);
    const rows: BinNodeView[] = page.rows;
    return { rows, nextCursor: page.nextCursor, trail, totals };
  });
}

/** The bins to draw on the map: the whole location, or one container's bins. */
export async function binMapAction(locationId: unknown, input: unknown) {
  return await runStock('stock:bins_view', async (ctx) => {
    const i = objectOf(input);
    const under =
      typeof i.underId === 'string' && i.underId !== '' ? idOf(i.underId, 'place') : null;
    return await getContainer().stockBins.map(ctx.companyId, idOf(locationId, 'location'), under);
  });
}

/** The bins to print labels for: the whole location, or one container's bins. */
export async function binLabelsAction(locationId: unknown, input: unknown) {
  return await runStock('stock:bins_view', async (ctx) => {
    const i = objectOf(input);
    const under =
      typeof i.underId === 'string' && i.underId !== '' ? idOf(i.underId, 'place') : null;
    return await getContainer().stockBins.labels(
      ctx.companyId,
      idOf(locationId, 'location'),
      under,
    );
  });
}

export async function updateBinAction(id: unknown, version: unknown, input: unknown) {
  return await runStock(
    'stock:bins_manage',
    async (ctx) => {
      const i = objectOf(input);
      await getContainer().stockBins.updateBin(ctx.companyId, idOf(id, 'bin'), version, {
        binTypeId: i.binTypeId,
        storageClass: i.storageClass,
        mixing: i.mixing,
        ranking: i.ranking,
        pickSequence: i.pickSequence,
        capacityUnits: i.capacityUnits,
        capacityWeightKg: i.capacityWeightKg,
        capacityVolumeM3: i.capacityVolumeM3,
        capacityPositions: i.capacityPositions,
        blockInbound: i.blockInbound,
        blockOutbound: i.blockOutbound,
        blockCount: i.blockCount,
        blockReason: i.blockReason,
      });
      return { done: true };
    },
    PATHS,
  );
}

export async function renameBinAction(id: unknown, segment: unknown) {
  return await runStock(
    'stock:bins_manage',
    async (ctx) =>
      await getContainer().stockBins.renameNode(
        ctx.companyId,
        idOf(id, 'place'),
        segment,
        ctx.userId,
      ),
    PATHS,
  );
}

export async function retireBinAction(id: unknown, reason: unknown) {
  return await runStock(
    'stock:bins_manage',
    async (ctx) =>
      await getContainer().stockBins.retire(ctx.companyId, idOf(id, 'place'), reason, ctx.userId),
    PATHS,
  );
}

export async function restoreBinAction(id: unknown) {
  return await runStock(
    'stock:bins_manage',
    async (ctx) =>
      await getContainer().stockBins.restore(ctx.companyId, idOf(id, 'place'), ctx.userId),
    PATHS,
  );
}

/** Which product belongs in which bin of a location: pick faces, default bins and preferred bins. */
export async function assignmentsPageAction(locationId: unknown, input: unknown) {
  return await runStock('stock:bins_view', async (ctx) => {
    const i = objectOf(input);
    return await getContainer().stockBinAssignments.page(
      ctx.companyId,
      idOf(locationId, 'location'),
      {
        query: typeof i.query === 'string' ? i.query : '',
        role: typeof i.role === 'string' ? i.role : '',
        cursor: typeof i.cursor === 'string' ? i.cursor : null,
      },
    );
  });
}

export async function createAssignmentAction(locationId: unknown, input: unknown) {
  return await runStock(
    'stock:bins_manage',
    async (ctx) => {
      const i = objectOf(input);
      return await getContainer().stockBinAssignments.create(
        ctx.companyId,
        idOf(locationId, 'location'),
        {
          productId: i.productId,
          binId: i.binId,
          role: i.role,
          minQuantity: i.minQuantity,
          maxQuantity: i.maxQuantity,
          fixed: i.fixed,
        },
        ctx.userId,
      );
    },
    PATHS,
  );
}

export async function updateAssignmentAction(id: unknown, version: unknown, input: unknown) {
  return await runStock(
    'stock:bins_manage',
    async (ctx) => {
      const i = objectOf(input);
      await getContainer().stockBinAssignments.update(
        ctx.companyId,
        idOf(id, 'assignment'),
        version,
        { role: i.role, minQuantity: i.minQuantity, maxQuantity: i.maxQuantity, fixed: i.fixed },
        ctx.userId,
      );
      return { done: true };
    },
    PATHS,
  );
}

export async function removeAssignmentAction(id: unknown) {
  return await runStock(
    'stock:bins_manage',
    async (ctx) => {
      await getContainer().stockBinAssignments.remove(
        ctx.companyId,
        idOf(id, 'assignment'),
        ctx.userId,
      );
      return { done: true };
    },
    PATHS,
  );
}

/** What stands in the way of switching a location on for bins, and what the switch would do. Nothing changes. */
export async function binGoLiveCheckAction(locationId: unknown) {
  return await runStock(
    'stock:bins_golive',
    async (ctx) =>
      await getContainer().stockBinModes.check(ctx.companyId, idOf(locationId, 'location')),
  );
}

export async function binGoLiveAction(locationId: unknown) {
  return await runStock(
    'stock:bins_golive',
    async (ctx) =>
      await getContainer().stockBinModes.goLive(
        ctx.companyId,
        idOf(locationId, 'location'),
        ctx.userId,
      ),
    [...PATHS, '/admin/inventory/by-location'],
  );
}

export async function binWindDownAction(locationId: unknown, reason: unknown) {
  return await runStock(
    'stock:bins_golive',
    async (ctx) =>
      await getContainer().stockBinModes.windDown(
        ctx.companyId,
        idOf(locationId, 'location'),
        reason,
        ctx.userId,
      ),
    [...PATHS, '/admin/inventory/by-location'],
  );
}

/** What is in the bins of a location, by product, bin code or label. */
export async function binStockPageAction(locationId: unknown, input: unknown) {
  return await runStock('stock:bins_view', async (ctx) => {
    const i = objectOf(input);
    return await getContainer().stockBinStock.page(ctx.companyId, idOf(locationId, 'location'), {
      query: typeof i.query === 'string' ? i.query : '',
      cursor: typeof i.cursor === 'string' ? i.cursor : null,
    });
  });
}

export async function moveBinStockAction(locationId: unknown, input: unknown) {
  return await runStock(
    'stock:bins_move',
    async (ctx) => {
      const i = objectOf(input);
      return await getContainer().stockBinStock.move(
        ctx.companyId,
        idOf(locationId, 'location'),
        {
          productId: i.productId,
          fromBinId: i.fromBinId,
          toBinId: i.toBinId,
          quantity: i.quantity,
          note: i.note,
        },
        ctx.userId,
      );
    },
    PATHS,
  );
}

/** The batches of all products, soonest expiry first. */
export async function lotsPageAction(input: unknown) {
  return await runStock('stock:bins_view', async (ctx) => {
    const i = objectOf(input);
    return await getContainer().stockLots.page(ctx.companyId, {
      query: typeof i.query === 'string' ? i.query : '',
      band: typeof i.band === 'string' ? i.band : 'all',
      withStock: i.withStock !== false,
      cursor: typeof i.cursor === 'string' ? i.cursor : null,
    });
  });
}

export async function lotHoldingsAction(lotId: unknown) {
  return await runStock('stock:bins_view', async (ctx) => ({
    holdings: await getContainer().stockLots.holdings(ctx.companyId, idOf(lotId, 'batch')),
  }));
}

export async function setLotStateAction(lotId: unknown, to: unknown, reason: unknown) {
  return await runStock(
    'stock:lots_hold',
    async (ctx) =>
      await getContainer().stockLots.setState(
        ctx.companyId,
        idOf(lotId, 'batch'),
        to,
        reason,
        ctx.userId,
      ),
    PATHS,
  );
}

/** Marks the batches whose date has passed as expired. */
export async function expireLotsAction() {
  return await runStock(
    'stock:lots_manage',
    async (ctx) => await getContainer().stockLots.expireDue(ctx.companyId),
    PATHS,
  );
}

export async function productTrackingAction(productId: unknown) {
  return await runStock(
    'stock:bins_view',
    async () =>
      await getContainer().stockLots.tracking(typeof productId === 'string' ? productId : ''),
  );
}

export async function setProductTrackingAction(productId: unknown, input: unknown) {
  return await runStock(
    'stock:lots_manage',
    async (ctx) => {
      const i = objectOf(input);
      return await getContainer().stockLots.setTracking(
        ctx.companyId,
        typeof productId === 'string' ? productId : '',
        { tracking: i.tracking, shelfLifeDays: i.shelfLifeDays, nearExpiryDays: i.nearExpiryDays },
        ctx.userId,
      );
    },
    PATHS,
  );
}

/** The put-away rules, for one location or for all, in the order they run. */
export async function putawayRulesAction(input: unknown) {
  return await runStock('stock:bins_view', async (ctx) => {
    const i = objectOf(input);
    const location =
      typeof i.locationId === 'string' && i.locationId !== ''
        ? idOf(i.locationId, 'location')
        : null;
    const rules = await getContainer().stockPutawayRules.list(
      ctx.companyId,
      location,
      typeof i.state === 'string' ? i.state : null,
    );
    return { rules };
  });
}

export async function savePutawayRuleAction(id: unknown, input: unknown) {
  return await runStock(
    'stock:bins_rules',
    async (ctx) =>
      await getContainer().stockPutawayRules.saveDraft(
        ctx.companyId,
        typeof id === 'string' && id !== '' ? idOf(id, 'rule') : null,
        objectOf(input),
        ctx.userId,
      ),
    PATHS,
  );
}

export async function publishPutawayRuleAction(id: unknown) {
  return await runStock(
    'stock:bins_rules',
    async (ctx) => {
      await getContainer().stockPutawayRules.publish(ctx.companyId, idOf(id, 'rule'), ctx.userId);
      return { done: true };
    },
    PATHS,
  );
}

export async function retirePutawayRuleAction(id: unknown, reason: unknown) {
  return await runStock(
    'stock:bins_rules',
    async (ctx) => {
      await getContainer().stockPutawayRules.retire(
        ctx.companyId,
        idOf(id, 'rule'),
        reason,
        ctx.userId,
      );
      return { done: true };
    },
    PATHS,
  );
}

export async function copyPutawayRuleToDraftAction(id: unknown) {
  return await runStock(
    'stock:bins_rules',
    async (ctx) =>
      await getContainer().stockPutawayRules.copyToDraft(
        ctx.companyId,
        idOf(id, 'rule'),
        ctx.userId,
      ),
    PATHS,
  );
}

export async function startStandardPutawayRulesAction() {
  return await runStock(
    'stock:bins_rules',
    async (ctx) => await getContainer().stockPutawayRules.startStandard(ctx.companyId, ctx.userId),
    PATHS,
  );
}

export async function productPutawayAction(productId: unknown) {
  return await runStock(
    'stock:bins_view',
    async () =>
      await getContainer().stockPutawayRules.productSettings(
        typeof productId === 'string' ? productId : '',
      ),
  );
}

export async function setProductPutawayAction(productId: unknown, input: unknown) {
  return await runStock(
    'stock:bins_rules',
    async (ctx) => {
      const i = objectOf(input);
      await getContainer().stockPutawayRules.setProductSettings(
        ctx.companyId,
        typeof productId === 'string' ? productId : '',
        { storageClass: i.storageClass, velocityClass: i.velocityClass },
        ctx.userId,
      );
      return { done: true };
    },
    PATHS,
  );
}

/** What the rules would do with an arrival, without moving anything. */
export async function simulatePutawayAction(locationId: unknown, input: unknown) {
  return await runStock('stock:bins_view', async (ctx) => {
    const i = objectOf(input);
    return await getContainer().stockPutawayRules.simulate(
      ctx.companyId,
      idOf(locationId, 'location'),
      {
        productId: i.productId,
        quantity: i.quantity,
        lotCode: i.lotCode,
        documentKind: i.documentKind,
        tryDraftId: i.tryDraftId,
      },
    );
  });
}
