import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { products } from '@/server/db/drizzle/schema';
import { classifyVelocity, type SpeedClass } from '@/lib/bins-reports';
import type { DecisionLog } from '@/server/kernel/decision-log/service';
import { businessDate } from '@/server/kernel/numbering/business-date';
import { StockError } from './errors';

/**
 * Sales speed (A, B, C) worked out from what was picked: how many sale lines each product had over a period. The products that
 * make up the first 80% of all lines are A, the next 15% B, the rest C. By default it only fills products that have no class yet,
 * so a class a person chose is never overwritten; with `overwrite` it sets all of them. Design: §4.9 (velocity class), §16.
 */
export class VelocityService {
  constructor(
    private readonly db: DrizzleDb,
    private readonly decisionLog: DecisionLog,
  ) {}

  async preview(days: number): Promise<{ classes: Map<string, SpeedClass>; counts: { a: number; b: number; c: number }; products: number; since: string }> {
    if (!Number.isInteger(days) || days < 7 || days > 730) throw new StockError('Look back 7 to 730 days.', 'BAD_PERIOD');
    const since = new Date(Date.parse(`${businessDate()}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10);
    const picked = [
      ...(await this.db.execute<{ product_id: string; lines: number }>(sql`
        SELECT m.product_id, count(*)::int AS lines FROM stock_movements m
          JOIN products p ON p.id = m.product_id AND p.deleted_at IS NULL AND p.inventory_kind = 'inventory'
         WHERE m.movement_type = 'sale_issue' AND m.occurred_at >= ${since}::date GROUP BY 1`)),
    ];
    const everyone = await this.db.select({ id: products.id }).from(products).where(and(isNull(products.deletedAt), eq(products.inventoryKind, 'inventory')));
    const seen = new Set(picked.map((p) => p.product_id));
    const classes = classifyVelocity([...picked.map((p) => ({ productId: p.product_id, lines: p.lines })), ...everyone.filter((p) => !seen.has(p.id)).map((p) => ({ productId: p.id, lines: 0 }))]);
    const counts = { a: 0, b: 0, c: 0 };
    const key = { A: 'a', B: 'b', C: 'c' } as const;
    for (const c of classes.values()) counts[key[c]] += 1;
    return { classes, counts, products: classes.size, since };
  }

  async apply(companyId: string, days: number, overwrite: boolean, actor: string): Promise<{ set: number; kept: number; counts: { a: number; b: number; c: number }; since: string }> {
    const plan = await this.preview(days);
    let set = 0;
    for (const cls of ['A', 'B', 'C'] as const) {
      const ids = [...plan.classes.entries()].filter(([, v]) => v === cls).map(([k]) => k);
      for (let i = 0; i < ids.length; i += 500) {
        const chunk = ids.slice(i, i + 500);
        const done = await this.db
          .update(products)
          .set({ velocityClass: cls })
          .where(and(inArray(products.id, chunk), overwrite ? sql`${products.velocityClass} IS DISTINCT FROM ${cls}` : isNull(products.velocityClass)))
          .returning({ id: products.id });
        set += done.length;
      }
    }
    const kept = plan.products - set;
    await this.decisionLog.record({ companyId, subject: { type: 'company', id: companyId }, action: 'stock.velocity.applied', actor: { type: 'user', id: actor }, inputs: { days, overwrite }, outcome: { set, kept, ...plan.counts } });
    return { set, kept, counts: plan.counts, since: plan.since };
  }
}
