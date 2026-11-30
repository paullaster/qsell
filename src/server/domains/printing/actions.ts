'use server';

import { printProfilesProblem, resolvePrintProfiles, type PrintProfiles } from '@/lib/print-profiles';
import { getContainer } from '@/server/di/container';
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
