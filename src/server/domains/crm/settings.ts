import { eq } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { crmSettings } from '@/server/db/drizzle/schema';
import type { DecisionLog } from '@/server/kernel/decision-log/service';
import type { CrmSettingsInput, RecordScope } from '@/lib/crm';
import { CrmError } from './contacts';

export interface CrmSettingsView {
  recordScope: RecordScope;
  quietFrom: string | null;
  quietTo: string | null;
  idleDealDays: number | null;
  slaPauseCustomer: boolean;
  slaPauseHold: boolean;
  slaPauseInternal: boolean;
  webChatEnabled: boolean;
  webChatGreeting: string | null;
  broadcastPerMinute: number | null;
  quietCustomerDays: number | null;
  version: number;
  updatedBy: string | null;
  updatedAt: string | null;
}

/** What a company that never saved CRM settings works with. */
export const DEFAULT_CRM_SETTINGS: CrmSettingsView = { recordScope: 'own', quietFrom: null, quietTo: null, idleDealDays: null, slaPauseCustomer: true, slaPauseHold: true, slaPauseInternal: false, webChatEnabled: false, webChatGreeting: null, broadcastPerMinute: null, quietCustomerDays: null, version: 0, updatedBy: null, updatedAt: null };

export async function readSettings(db: Pick<DrizzleDb, 'select'>, companyId: string): Promise<CrmSettingsView> {
  const [row] = await db.select().from(crmSettings).where(eq(crmSettings.companyId, companyId)).limit(1);
  if (row === undefined) return DEFAULT_CRM_SETTINGS;
  return { recordScope: row.recordScope as RecordScope, quietFrom: row.quietFrom, quietTo: row.quietTo, idleDealDays: row.idleDealDays, slaPauseCustomer: row.slaPauseCustomer, slaPauseHold: row.slaPauseHold, slaPauseInternal: row.slaPauseInternal, webChatEnabled: row.webChatEnabled, webChatGreeting: row.webChatGreeting, broadcastPerMinute: row.broadcastPerMinute, quietCustomerDays: row.quietCustomerDays, version: row.version, updatedBy: row.updatedBy, updatedAt: row.updatedAt.toISOString() };
}

/** Saves the settings and writes what changed to the decision log (names and values are plain choices, nothing secret). */
export async function saveSettings(db: DrizzleDb, decisions: DecisionLog, companyId: string, actorId: string, input: CrmSettingsInput): Promise<CrmSettingsView> {
  await db.transaction(async (tx) => {
    const [before] = await tx.select().from(crmSettings).where(eq(crmSettings.companyId, companyId)).limit(1).for('update');
    const current = before?.version ?? 0;
    if (input.expectedVersion !== undefined && input.expectedVersion !== current) throw new CrmError('Someone else changed these settings. Open the page again to see their changes.', 'CONFLICT');
    const values = { recordScope: input.recordScope, quietFrom: input.quietFrom, quietTo: input.quietTo, idleDealDays: input.idleDealDays, slaPauseCustomer: input.slaPauseCustomer, slaPauseHold: input.slaPauseHold, slaPauseInternal: input.slaPauseInternal, webChatEnabled: input.webChatEnabled, webChatGreeting: input.webChatGreeting, broadcastPerMinute: input.broadcastPerMinute, quietCustomerDays: input.quietCustomerDays, updatedBy: actorId, updatedAt: new Date() };
    if (before === undefined) await tx.insert(crmSettings).values({ companyId, ...values });
    else await tx.update(crmSettings).set({ ...values, version: before.version + 1 }).where(eq(crmSettings.companyId, companyId));
    await decisions.record(
      { companyId, actor: { type: 'user', id: actorId }, subject: { type: 'crm_settings', id: companyId }, action: 'crm_settings.changed', inputs: { recordScope: before?.recordScope ?? 'own', quietFrom: before?.quietFrom ?? null, quietTo: before?.quietTo ?? null, idleDealDays: before?.idleDealDays ?? null }, outcome: { recordScope: input.recordScope, quietFrom: input.quietFrom, quietTo: input.quietTo, idleDealDays: input.idleDealDays, slaPauseCustomer: input.slaPauseCustomer, slaPauseHold: input.slaPauseHold, slaPauseInternal: input.slaPauseInternal, webChatEnabled: input.webChatEnabled, broadcastPerMinute: input.broadcastPerMinute, quietCustomerDays: input.quietCustomerDays } },
      tx,
    );
  });
  return await readSettings(db, companyId);
}
