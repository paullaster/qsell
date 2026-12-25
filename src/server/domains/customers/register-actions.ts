'use server';

import { drizzleDb } from '@/server/db/drizzle/client';
import { canPermission } from '@/server/domains/access-control/guard';
import { getContainer } from '@/server/di/container';
import { runSetting } from '@/server/domains/settings/action-runner';
import { SettingsError } from '@/server/domains/settings/errors';
import { businessTimeZone } from '@/server/kernel/numbering/business-date';
import { BULK_STEPS, isBulkStep, readCustomerFilter } from '@/lib/customer-register';
import { customerTotals, listCustomers, runCustomerBulk } from './customer-register';

const PATHS = ['/admin/customers', '/admin/customers/list'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const obj = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {});

/** One page of the customer list for what was asked. The request is untrusted and read again here; each page carries the cursor for the next. */
export async function customerRegisterAction(input: unknown) {
  return await runSetting('customers:read', async ({ companyId }) => {
    const raw = obj(input);
    const cursor = typeof raw.cursor === 'string' && raw.cursor.length > 0 ? raw.cursor.slice(0, 600) : null;
    const page = await listCustomers(drizzleDb, companyId, readCustomerFilter(raw), businessTimeZone(), cursor);
    const [create, update, exportFiles, groups] = await Promise.all([canPermission('customers:create'), canPermission('customers:update'), canPermission('customers:export'), canPermission('pricing:manage')]);
    return { rows: page.rows, nextCursor: page.next, can: { create, update, export: exportFiles, groups } };
  });
}

/** The figures over everything a request matches: how many customers, how many owe and how much, who is over their limit or blocked. */
export async function customerRegisterTotalsAction(input: unknown) {
  return await runSetting('customers:read', async ({ companyId }) => await customerTotals(drizzleDb, companyId, readCustomerFilter(obj(input)), businessTimeZone()));
}

/**
 * One step on the ticked customers: block, unblock, make inactive or active, or add to a customer group. The permission is the step's own
 * (changing customers, or managing pricing groups), and the answer names each customer that could not take it, with the reason.
 */
export async function customerBulkAction(input: unknown) {
  const raw = obj(input);
  const step = isBulkStep(raw.step) ? raw.step : null;
  if (step === null) return { ok: false as const, error: 'That step is not one this list takes for several customers at once.' };
  return await runSetting(
    BULK_STEPS[step].needs,
    async ({ companyId, userId }) => {
      const ids = (Array.isArray(raw.ids) ? raw.ids : []).filter((x): x is string => typeof x === 'string' && UUID.test(x));
      const groupId = typeof raw.groupId === 'string' && UUID.test(raw.groupId) ? raw.groupId : undefined;
      if (step === 'add_to_group' && groupId === undefined) throw new SettingsError('Choose a customer group.', 'INVALID');
      try {
        const results = await runCustomerBulk(drizzleDb, getContainer().decisionLog, companyId, userId, {
          step,
          ids,
          ...(typeof raw.block === 'string' ? { block: raw.block } : {}),
          ...(groupId === undefined ? {} : { groupId }),
        });
        return { step, words: BULK_STEPS[step].words, results };
      } catch (error) {
        // The rules written for the person (nothing chosen, too many, no such group) are told as they are.
        if (error instanceof Error && /^(Choose|Take at most)/.test(error.message)) throw new SettingsError(error.message, 'INVALID');
        throw error;
      }
    },
    { paths: PATHS },
  );
}
