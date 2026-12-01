'use server';

import { printProfilesProblem, resolvePrintProfiles, type PrintProfiles } from '@/lib/print-profiles';
import { getContainer } from '@/server/di/container';
import { drizzleDb } from '@/server/db/drizzle/client';
import { PrintHistory, type PrintHistoryFilter, type PrintHistoryRow, type PrintHistoryTotals } from './print-history';
import { runSetting } from '@/server/domains/settings/action-runner';
import { SettingsError } from '@/server/domains/settings/errors';

const PATHS = ['/admin/settings/printing'];

/** How each kind of document is set to print, for the settings screen. */
export async function printSettingsScreenAction() {
  return await runSetting('company:manage', ({ company }): Promise<PrintProfiles> => Promise.resolve(resolvePrintProfiles(company.uiConfig.printProfiles)));
}

/** Saves the choices for every kind of document. The server checks them again and stores only what it understands. */
export async function savePrintSettingsAction(raw: unknown) {
  return await runSetting(
    'company:manage',
    async (): Promise<PrintProfiles> => {
      const problem = printProfilesProblem(raw);
      if (problem !== null) throw new SettingsError(problem);
      const row = await getContainer().companySettings.setPrintProfiles(resolvePrintProfiles(raw));
      return resolvePrintProfiles(row.uiConfig.printProfiles);
    },
    { paths: PATHS },
  );
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

function historyFilter(raw: unknown): PrintHistoryFilter {
  const input = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  return {
    ...(typeof input.kind === 'string' ? { kind: input.kind } : {}),
    ...(typeof input.from === 'string' && DAY.test(input.from) ? { from: input.from } : {}),
    ...(typeof input.to === 'string' && DAY.test(input.to) ? { to: input.to } : {}),
    ...(typeof input.query === 'string' ? { query: input.query } : {}),
    cursor: typeof input.cursor === 'string' ? input.cursor : null,
  };
}

/** One page of the printouts made, newest first. The request is untrusted. */
export async function printHistoryPageAction(raw: unknown) {
  return await runSetting('company:manage', ({ companyId }): Promise<{ rows: PrintHistoryRow[]; nextCursor: string | null }> => new PrintHistory(drizzleDb).page(companyId, historyFilter(raw)));
}

/** What the whole filter adds up to, not one page. */
export async function printHistoryTotalsAction(raw: unknown) {
  return await runSetting('company:manage', ({ companyId }): Promise<PrintHistoryTotals> => new PrintHistory(drizzleDb).totals(companyId, historyFilter(raw)));
}
