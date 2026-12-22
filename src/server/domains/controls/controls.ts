import { and, eq } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { companyControls } from '@/server/db/drizzle/schema';
import { FinanceError, type FinanceContext } from '@/server/domains/finance/errors';
import { CONTROLS, controlsOf, type ControlConcern } from './registry';

type Tx = Parameters<Parameters<DrizzleDb['transaction']>[0]>[0];

/** Whether the company has relaxed a separation of duty. Off (enforced) unless the company turned it on. */
export async function isRelaxed(db: Tx | DrizzleDb, companyId: string, key: string): Promise<boolean> {
  const [row] = await db.select({ on: companyControls.relaxed }).from(companyControls).where(and(eq(companyControls.companyId, companyId), eq(companyControls.control, key)));
  return row?.on ?? false;
}

export async function controlSettings(db: DrizzleDb, companyId: string, concern: ControlConcern): Promise<{ key: string; label: string; hint: string; relaxed: boolean }[]> {
  const rows = await db.select({ key: companyControls.control, on: companyControls.relaxed }).from(companyControls).where(eq(companyControls.companyId, companyId));
  const on = new Map(rows.map((r) => [r.key, r.on]));
  return controlsOf(concern).map((c) => ({ key: c.key, label: c.label, hint: c.hint, relaxed: on.get(c.key) ?? false }));
}

export async function setControl(db: DrizzleDb, ctx: FinanceContext, key: string, relaxed: boolean): Promise<void> {
  if (!CONTROLS.some((c) => c.key === key)) throw new FinanceError('INVALID', 'That control does not exist.');
  const values = { companyId: ctx.companyId, control: key, relaxed, changedBy: ctx.actor.id, changedAt: new Date() };
  await db.insert(companyControls).values(values).onConflictDoUpdate({ target: [companyControls.companyId, companyControls.control], set: { relaxed, changedBy: ctx.actor.id, changedAt: new Date() } });
}
