'use server';

import { drizzleDb } from '@/server/db/drizzle/client';
import { runSetting } from '@/server/domains/settings/action-runner';
import { SettingsError } from '@/server/domains/settings/errors';
import { businessDate, businessTimeZone } from '@/server/kernel/numbering/business-date';
import { isUuid } from '@/lib/crm';
import { addDays, readPeriod } from '@/lib/crm-reports';
import { zonedInstant } from '@/lib/crm-sla';
import { CrmError } from './contacts';
import { customer360 } from './customer360';
import { crmReport } from './reports';

const friendly = (error: unknown): string | null => (error instanceof CrmError ? error.message : null);

export async function crmReportAction(input: unknown) {
  return await runSetting('crm_reports:view', async ({ companyId }) => {
    const today = businessDate();
    const read = readPeriod(input, today);
    if (!read.ok) throw new SettingsError(read.error, 'INVALID');
    const tz = businessTimeZone();
    return await crmReport(drizzleDb, companyId, read.value, new Date(zonedInstant(read.value.from, 0, tz)), new Date(zonedInstant(addDays(read.value.to, 1), 0, tz)), today);
  }, { friendly });
}

export async function customer360Action(customerId: unknown) {
  return await runSetting('crm_contacts:read', async ({ companyId }) => {
    if (!isUuid(customerId)) throw new SettingsError('That customer could not be found.', 'NOT_FOUND');
    try {
      return await customer360(drizzleDb, companyId, customerId, businessDate());
    } catch (error) {
      if (error instanceof CrmError) throw new SettingsError(error.message, error.code);
      throw error;
    }
  }, { friendly });
}
