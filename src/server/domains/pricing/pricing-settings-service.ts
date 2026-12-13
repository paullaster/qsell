import { eq } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { pricingSettings } from '@/server/db/drizzle/schema';
import type { DecisionLog } from '@/server/kernel/decision-log/service';
import { SettingsError } from '@/server/domains/settings/errors';
import type { PricingSettingsView } from '@/lib/unit-prices';

const CHOICES = ['none', 'piece_breaks'] as const;
const WEIGHT_CHOICES = ['own', 'pieces'] as const;

/**
 * How a company prices units of an item that have a price of their own. One row for each company; no row means the default, which is
 * that a price set on the item is the unit's price. A change is checked against the version the person was looking at, so two people
 * changing it at once cannot undo each other, and is recorded with the old and the new way. Design: docs/architecture/unit-pricing.md.
 */
export class PricingSettingsService {
  constructor(
    private readonly db: DrizzleDb,
    private readonly decisionLog: DecisionLog,
    private readonly onChanged: (companyId: string) => void,
  ) {}

  async get(companyId: string): Promise<PricingSettingsView> {
    const [row] = await this.db.select().from(pricingSettings).where(eq(pricingSettings.companyId, companyId));
    return { unitPriceBreaks: row?.unitPriceBreaks === 'piece_breaks' ? 'piece_breaks' : 'none', cartonWeight: row?.cartonWeight === 'pieces' ? 'pieces' : 'own', version: row?.version ?? 0 };
  }

  async save(companyId: string, input: { unitPriceBreaks: unknown; cartonWeight?: unknown; version: unknown }, actor: string): Promise<PricingSettingsView> {
    const choice = CHOICES.find((c) => c === input.unitPriceBreaks);
    if (choice === undefined) throw new SettingsError('Choose how carton prices work.', 'INVALID');
    const weight = input.cartonWeight === undefined ? undefined : WEIGHT_CHOICES.find((c) => c === input.cartonWeight);
    if (input.cartonWeight !== undefined && weight === undefined) throw new SettingsError('Choose how the weight of a carton is worked out.', 'INVALID');
    if (typeof input.version !== 'number' || !Number.isInteger(input.version) || input.version < 0) throw new SettingsError('This screen is out of date. Reload it and try again.', 'CONFLICT');
    const version = input.version;
    await this.db.transaction(async (tx) => {
      const [row] = await tx.select().from(pricingSettings).where(eq(pricingSettings.companyId, companyId)).for('update');
      if ((row?.version ?? 0) !== version) throw new SettingsError('Someone else has changed this. Reload the screen to see it, then try again.', 'CONFLICT');
      const before = row?.unitPriceBreaks ?? 'none';
      const weightBefore = row?.cartonWeight ?? 'own';
      const weightNow = weight ?? weightBefore;
      if (row === undefined) await tx.insert(pricingSettings).values({ companyId, unitPriceBreaks: choice, cartonWeight: weightNow, version: 1, updatedBy: actor });
      else await tx.update(pricingSettings).set({ unitPriceBreaks: choice, cartonWeight: weightNow, version: version + 1, updatedBy: actor, updatedAt: new Date() }).where(eq(pricingSettings.companyId, companyId));
      if (weightBefore !== weightNow) {
        await this.decisionLog.record({ companyId, subject: { type: 'pricing_settings', id: companyId }, action: 'pricing.carton_weight_changed', actor: { type: 'user', id: actor }, from: weightBefore, to: weightNow }, tx);
      }
      if (before !== choice) {
        await this.decisionLog.record({ companyId, subject: { type: 'pricing_settings', id: companyId }, action: 'pricing.unit_price_breaks_changed', actor: { type: 'user', id: actor }, from: before, to: choice }, tx);
      }
    });
    this.onChanged(companyId);
    return await this.get(companyId);
  }
}
