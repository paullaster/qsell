'use server';

import { getContainer } from '@/server/di/container';
import { runSetting, type SettingsResult } from '@/server/domains/settings/action-runner';
import type { PricingSettingsView } from '@/lib/unit-prices';
import { PricingSettingsService } from './pricing-settings-service';

async function service(): Promise<PricingSettingsService> {
  const { drizzleDb } = await import('@/server/db/drizzle/client');
  const c = getContainer();
  return new PricingSettingsService(drizzleDb, c.decisionLog, (companyId) => c.pricing.invalidate(companyId));
}

/** How a company prices units that have a price of their own. Anyone who may see pricing can read it. */
export async function pricingSettingsAction(): Promise<SettingsResult<PricingSettingsView>> {
  return await runSetting('pricing:read', async (ctx) => await (await service()).get(ctx.companyId));
}

export async function savePricingSettingsAction(input: { unitPriceBreaks: unknown; cartonWeight?: unknown; version: unknown }): Promise<SettingsResult<PricingSettingsView>> {
  return await runSetting('pricing:manage', async (ctx) => await (await service()).save(ctx.companyId, input, ctx.userId), { paths: ['/admin/pricing/unit-prices'] });
}
