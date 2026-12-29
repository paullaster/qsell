'use server';

import { requirePermission } from '@/server/domains/access-control/guard';
import { runSetting } from '@/server/domains/settings/action-runner';
import { CurrencyDomainService, type FinanceLink } from './service';
import type { CurrencyConfig } from '@/types/index';

const PATHS = ['/admin/currencies'];

export async function listCurrenciesAction(): Promise<CurrencyConfig[]> {
  return CurrencyDomainService.getAll();
}

/** The currencies screen: each currency, marked with the books' rate that decides its rate when there is one, and the company's own currency. */
export async function listCurrenciesAdminAction(): Promise<{ currencies: CurrencyConfig[]; link: FinanceLink }> {
  await requirePermission('currencies:manage');
  return CurrencyDomainService.getAllForAdmin();
}

export async function createCurrencyAction(data: CurrencyConfig) {
  return await runSetting('currencies:manage', async () => await CurrencyDomainService.create(data), { paths: PATHS });
}

export async function updateCurrencyAction(code: string, updates: Partial<CurrencyConfig>) {
  return await runSetting('currencies:manage', async () => await CurrencyDomainService.update(code, updates), { paths: PATHS });
}

export async function deleteCurrencyAction(code: string) {
  return await runSetting('currencies:manage', async () => await CurrencyDomainService.remove(code), { paths: PATHS });
}
