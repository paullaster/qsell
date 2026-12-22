'use server';

import { getContainer } from '@/server/di/container';
import { run } from '@/server/domains/finance/action-runner';
import { FinanceError } from '@/server/domains/finance/errors';
import { controlSettings, setControl } from './controls';
import { CONTROLS, type ControlConcern } from './registry';

const CONCERNS: ControlConcern[] = ['purchasing', 'payments', 'petty_cash', 'stock', 'receivables'];
const PATHS = ['/admin/settings'];

/** The controls of one concern with what the company has chosen. */
export async function controlsAction(concern: string) {
  return await run('controls:manage', { surface: 'settings/controls', action: 'view' }, async (ctx) => {
    if (!CONCERNS.includes(concern as ControlConcern)) throw new FinanceError('NOT_FOUND', 'That settings page does not exist.');
    return await controlSettings(getContainer().db, ctx.companyId, concern as ControlConcern);
  });
}

/** Allows or requires again a separation of duty. The change is recorded with who made it and when. */
export async function saveControlsAction(input: unknown) {
  return await run('controls:manage', { surface: 'settings/controls', action: 'save' }, async (ctx) => {
    const list = Array.isArray(input) ? input : [];
    for (const raw of list.slice(0, CONTROLS.length)) {
      const row = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
      if (typeof row.key !== 'string') continue;
      await setControl(getContainer().db, ctx, row.key, row.relaxed === true);
    }
  }, PATHS);
}
