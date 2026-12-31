'use server';

import { requireBaseCurrency } from '@/server/domains/currencies/base';
import { drizzleDb } from '@/server/db/drizzle/client';
import { canPermission } from '@/server/domains/access-control/guard';
import { runSetting, type SettingsContext } from '@/server/domains/settings/action-runner';
import { SettingsError } from '@/server/domains/settings/errors';
import { isUuid } from '@/lib/crm';
import { readOppFilter, readOpportunity, readProbability, readStageName } from '@/lib/crm-opportunities';
import { CrmError } from './contacts';
import { assignOpportunities, createOpportunity, forecast, listOpportunities, markLost, markWon, moveOpportunity, opportunityLines, opportunityTotals, raiseQuote, reopenOpportunity, updateOpportunity, type OppViewer } from './opportunities';
import { addLossReason, addPipeline, addStage, listLossReasons, listPipelines, makeDefaultPipeline, moveStage, removeStage, renamePipeline, renameStage, setLossReasonActive, setPipelineActive, setStageProbability } from './pipeline';
import { readSettings } from './settings';
import { applyActivityRules } from './activities';
import { businessDate } from '@/server/kernel/numbering/business-date';
import { eq } from 'drizzle-orm';
import { crmOpportunities } from '@/server/db/drizzle/schema';
import { listSources } from './leads';

const PATHS = ['/admin/crm/opportunities', '/admin/settings/crm'];
const obj = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {});
const friendly = (error: unknown): string | null => (error instanceof CrmError ? error.message : null);

async function asked<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof CrmError) throw new SettingsError(error.message, error.code);
    throw error;
  }
}
const checked = <T>(r: { ok: true; value: T } | { ok: false; error: string }): T => {
  if (!r.ok) throw new SettingsError(r.error, 'INVALID');
  return r.value;
};
const idOf = (v: unknown): string => {
  if (!isUuid(v)) throw new SettingsError('That record could not be found.', 'NOT_FOUND');
  return v;
};
async function viewer(ctx: SettingsContext): Promise<OppViewer> {
  const [settings, all] = await Promise.all([readSettings(drizzleDb, ctx.companyId), canPermission('crm_opportunities:read_all')]);
  return { userId: ctx.userId, scope: settings.recordScope, canSeeAll: all, idleDays: settings.idleDealDays };
}

export async function opportunityListAction(input: unknown) {
  return await runSetting('crm_opportunities:read', async (ctx) => {
    const raw = obj(input);
    const cursor = typeof raw.cursor === 'string' && raw.cursor.length > 0 ? raw.cursor.slice(0, 600) : null;
    const [page, sources, , create, update, close, quotes] = await Promise.all([
      viewer(ctx).then((v) => listOpportunities(drizzleDb, ctx.companyId, readOppFilter(raw), v, cursor)),
      listSources(drizzleDb, ctx.companyId),
      // The reasons offered when a deal is marked lost are read from the table by the lookup, which does not make the starting
      // ones: a company that has never opened the settings would be offered none.
      listLossReasons(drizzleDb, ctx.companyId),
      canPermission('crm_opportunities:create'),
      canPermission('crm_opportunities:update'),
      canPermission('crm_opportunities:close'),
      canPermission('quotes:create'),
    ]);
    return { rows: page.rows, nextCursor: page.next, sources: sources.filter((s) => s.isActive), can: { create, update, close, quote: quotes } };
  });
}

export async function opportunityTotalsAction(input: unknown) {
  return await runSetting('crm_opportunities:read', async (ctx) => await opportunityTotals(drizzleDb, ctx.companyId, readOppFilter(obj(input)), await viewer(ctx)));
}

export async function forecastAction() {
  return await runSetting('crm_opportunities:read', async (ctx) => await forecast(drizzleDb, ctx.companyId, await viewer(ctx)));
}

export async function opportunityLinesAction(id: unknown) {
  return await runSetting('crm_opportunities:read', async ({ companyId }) => await opportunityLines(drizzleDb, companyId, idOf(id)));
}

export async function createOpportunityAction(input: unknown) {
  return await runSetting('crm_opportunities:create', async ({ companyId, userId }) => await asked(async () => ({ id: await createOpportunity(drizzleDb, companyId, userId, checked(readOpportunity(input))) })), { paths: PATHS, friendly });
}

export async function updateOpportunityAction(input: unknown) {
  return await runSetting('crm_opportunities:update', async ({ companyId, userId }) => {
    const raw = obj(input);
    await asked(async () => await updateOpportunity(drizzleDb, companyId, userId, idOf(raw.id), checked(readOpportunity(raw)), typeof raw.expectedVersion === 'number' ? raw.expectedVersion : undefined));
    return { id: raw.id };
  }, { paths: PATHS, friendly });
}

export async function moveOpportunityAction(input: unknown) {
  return await runSetting('crm_opportunities:update', async ({ companyId, userId }) => {
    const raw = obj(input);
    await asked(async () => await moveOpportunity(drizzleDb, companyId, userId, idOf(raw.id), idOf(raw.stageId)));
    return { id: raw.id };
  }, { paths: PATHS, friendly });
}

export async function assignOpportunitiesAction(input: unknown) {
  return await runSetting('crm_opportunities:update', async ({ companyId, userId }) => {
    const raw = obj(input);
    const ids = Array.isArray(raw.ids) ? raw.ids.filter((x): x is string => typeof x === 'string') : [];
    return { moved: await asked(async () => await assignOpportunities(drizzleDb, companyId, userId, ids, raw.take === true ? userId : null)) };
  }, { paths: PATHS, friendly });
}

/** Raises a quote from the deal's products. It needs the right to make quotes as well, since the quote is a selling document of its own. */
export async function raiseQuoteAction(input: unknown) {
  return await runSetting('crm_opportunities:update', async ({ companyId, userId }) => {
    if (!(await canPermission('quotes:create'))) throw new SettingsError('You may not raise quotes.', 'FORBIDDEN');
    const { SalesQuoteService } = await import('@/server/domains/quotes/service');
    const { blankQuoteForm } = await import('@/server/domains/quotes/quote-forms');
    const make = async (d: Parameters<Parameters<typeof raiseQuote>[1]>[0]) => {
      const made = await new SalesQuoteService().create(userId, {
        ...blankQuoteForm(new Date(), await requireBaseCurrency(drizzleDb, companyId)),
        customerId: d.customerId,
        customerName: d.customerName,
        customerEmail: d.customerEmail ?? '',
        customerPhone: d.customerPhone ?? '',
        lines: d.lines.map((l) => ({ productId: l.productId, quantity: l.quantity, unitId: l.unitId, discountPercent: 0, priceMode: 'catalog' as const })),
      });
      return { id: made.id, quoteNumber: made.quoteNumber };
    };
    const dealId = idOf(obj(input).id);
    const made = await asked(async () => await raiseQuote(drizzleDb, make, companyId, userId, dealId));
    const [deal] = await drizzleDb.select({ ownerId: crmOpportunities.ownerId, customerId: crmOpportunities.customerId }).from(crmOpportunities).where(eq(crmOpportunities.id, dealId)).limit(1);
    await applyActivityRules(drizzleDb, companyId, 'quote_raised', { ownerId: deal?.ownerId ?? userId, customerId: deal?.customerId ?? null, opportunityId: dealId }, businessDate());
    return made;
  }, { paths: [...PATHS, '/admin/quotes'], friendly });
}

export async function markWonAction(input: unknown) {
  return await runSetting('crm_opportunities:close', async ({ companyId, userId }) => {
    await asked(async () => await markWon(drizzleDb, companyId, userId, idOf(obj(input).id)));
    return { id: obj(input).id };
  }, { paths: PATHS, friendly });
}

const reasonOf = (v: unknown): string => {
  if (!isUuid(v)) throw new SettingsError('Choose why it was lost.', 'INVALID');
  return v;
};

export async function markLostAction(input: unknown) {
  return await runSetting('crm_opportunities:close', async ({ companyId, userId }) => {
    const raw = obj(input);
    await asked(async () => await markLost(drizzleDb, companyId, userId, idOf(raw.id), reasonOf(raw.reasonId), typeof raw.note === 'string' ? raw.note : null));
    return { id: raw.id };
  }, { paths: PATHS, friendly });
}

export async function reopenOpportunityAction(input: unknown) {
  return await runSetting('crm_opportunities:close', async ({ companyId, userId }) => {
    await asked(async () => await reopenOpportunity(drizzleDb, companyId, userId, idOf(obj(input).id)));
    return { id: obj(input).id };
  }, { paths: PATHS, friendly });
}

// ── Pipelines, steps and loss reasons (CRM settings) ──────────────────────

export async function pipelineSettingsAction() {
  return await runSetting('crm_pipelines:manage', async ({ companyId }) => ({ pipelines: await listPipelines(drizzleDb, companyId), reasons: await listLossReasons(drizzleDb, companyId) }));
}

const manage = async <T>(work: (ctx: SettingsContext, raw: Record<string, unknown>) => Promise<T>, input: unknown) =>
  await runSetting('crm_pipelines:manage', async (ctx) => await asked(async () => await work(ctx, obj(input))), { paths: PATHS, friendly });

export const addPipelineAction = async (input: unknown) => await manage(async (c, r) => { await addPipeline(drizzleDb, c.companyId, checked(readStageName(r.name))); return { ok: true }; }, input);
export const renamePipelineAction = async (input: unknown) => await manage(async (c, r) => { await renamePipeline(drizzleDb, c.companyId, idOf(r.id), checked(readStageName(r.name))); return { ok: true }; }, input);
export const setPipelineActiveAction = async (input: unknown) => await manage(async (c, r) => { await setPipelineActive(drizzleDb, c.companyId, idOf(r.id), r.active === true); return { ok: true }; }, input);
export const makeDefaultPipelineAction = async (input: unknown) => await manage(async (c, r) => { await makeDefaultPipeline(drizzleDb, c.companyId, idOf(r.id)); return { ok: true }; }, input);
export const addStageAction = async (input: unknown) => await manage(async (c, r) => { await addStage(drizzleDb, c.companyId, idOf(r.pipelineId), checked(readStageName(r.name))); return { ok: true }; }, input);
export const renameStageAction = async (input: unknown) => await manage(async (c, r) => { await renameStage(drizzleDb, c.companyId, idOf(r.id), checked(readStageName(r.name))); return { ok: true }; }, input);
export const setStageProbabilityAction = async (input: unknown) => await manage(async (c, r) => { await setStageProbability(drizzleDb, c.companyId, idOf(r.id), checked(readProbability(r.probability))); return { ok: true }; }, input);
export const moveStageAction = async (input: unknown) => await manage(async (c, r) => { await moveStage(drizzleDb, c.companyId, idOf(r.id), r.direction === 'up' ? 'up' : 'down'); return { ok: true }; }, input);
export const removeStageAction = async (input: unknown) => await manage(async (c, r) => { await removeStage(drizzleDb, c.companyId, idOf(r.id)); return { ok: true }; }, input);
export const addLossReasonAction = async (input: unknown) => await manage(async (c, r) => { await addLossReason(drizzleDb, c.companyId, typeof r.name === 'string' ? r.name : ''); return { ok: true }; }, input);
export const setLossReasonActiveAction = async (input: unknown) => await manage(async (c, r) => { await setLossReasonActive(drizzleDb, c.companyId, idOf(r.id), r.active === true); return { ok: true }; }, input);
