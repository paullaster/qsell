import { and, eq, sql } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { financeSettings, productPostingGroups, products } from '@/server/db/drizzle/schema';
import type { DecisionLog } from '@/server/kernel/decision-log/service';
import type { PostingSetupService } from '@/server/domains/finance/posting-setup-service';
import { SettingsError } from '@/server/domains/settings/errors';
import { lockReason, PURPOSE_WORDS, REQUIRED_PURPOSES, type ItemPostingView } from '@/lib/item-posting';
import { businessDate } from '@/server/kernel/numbering/business-date';

const NOT_FOUND = 'That item could not be found.';

type Row = Record<string, unknown>;

/**
 * The finance posting group of an item. Posting reads it: the item's sales, returns, stock and cost of sales go to the accounts of its
 * group, and an item with no group posts under the company's default group as it always did. Changing it changes what reaches the
 * general ledger, so it needs the finance permission to edit posting setup, and it is held while stock sits in the books under the old
 * group. Design: docs/architecture/item-card.md, slice IC-5.
 */
export class ItemPostingGroupService {
  constructor(
    private readonly db: DrizzleDb,
    private readonly decisionLog: DecisionLog,
    private readonly setup: PostingSetupService,
  ) {}

  async view(companyId: string, productId: string): Promise<ItemPostingView> {
    const [row] = await this.db
      .select({ id: productPostingGroups.id, code: productPostingGroups.code, name: productPostingGroups.name })
      .from(products)
      .leftJoin(productPostingGroups, and(eq(productPostingGroups.id, products.productPostingGroupId), eq(productPostingGroups.companyId, companyId)))
      .where(and(eq(products.id, productId), sql`${products.deletedAt} IS NULL`))
      .limit(1);
    if (row === undefined) throw new SettingsError(NOT_FOUND, 'NOT_FOUND');
    const [fs] = await this.db.select({ g: financeSettings.defaultProductGroup }).from(financeSettings).where(eq(financeSettings.companyId, companyId));
    return {
      group: row.id === null || row.code === null || row.name === null ? null : { id: row.id, code: row.code, name: row.name },
      defaultCode: fs?.g ?? 'GOODS',
      lockedBecause: await this.locked(companyId, productId),
    };
  }

  private async locked(companyId: string, productId: string): Promise<string | null> {
    const [fs] = await this.db.select({ live: financeSettings.inventoryGlGoLive }).from(financeSettings).where(eq(financeSettings.companyId, companyId));
    const stockInBooks = fs?.live !== null && fs?.live !== undefined;
    if (!stockInBooks) return null;
    const [r] = [
      ...(await this.db.execute<Row>(sql`
        SELECT (SELECT COALESCE(SUM(on_hand), 0) FROM stock_balances WHERE company_id = ${companyId}::uuid AND product_id = ${productId}) AS on_hand,
               (SELECT count(*) FROM finance_inventory_events WHERE company_id = ${companyId}::uuid AND product_id = ${productId} AND status IN ('pending', 'failed')) AS waiting`)),
    ];
    return lockReason({ stockInBooks, onHand: Number(r?.on_hand ?? 0), waitingChanges: Number(r?.waiting ?? 0) });
  }

  /** Gives the item a group, or takes it back to the company's default group with null. */
  async set(companyId: string, productId: string, groupId: unknown, actor: string): Promise<ItemPostingView> {
    const wanted = groupId === null || groupId === undefined || groupId === '' ? null : groupId;
    if (wanted !== null && (typeof wanted !== 'string' || !/^[0-9a-f-]{36}$/i.test(wanted))) throw new SettingsError('That posting group could not be found.', 'NOT_FOUND');
    const before = await this.view(companyId, productId);
    if ((before.group?.id ?? null) === wanted) return before;
    if (before.lockedBecause !== null) throw new SettingsError(before.lockedBecause, 'CONFLICT');

    const [fs] = await this.db.select().from(financeSettings).where(eq(financeSettings.companyId, companyId));
    let chosen: { id: string; code: string; name: string } | null = null;
    if (wanted !== null) {
      const [g] = await this.db
        .select({ id: productPostingGroups.id, code: productPostingGroups.code, name: productPostingGroups.name })
        .from(productPostingGroups)
        .where(and(eq(productPostingGroups.id, wanted), eq(productPostingGroups.companyId, companyId)))
        .limit(1);
      if (g === undefined) throw new SettingsError('That posting group could not be found.', 'NOT_FOUND');
      chosen = g;
      // A group that lacks an account would make every sale or receipt of this item fail to post, so it is refused here, naming what is missing.
      if (fs !== undefined) {
        const missing: string[] = [];
        for (const purpose of REQUIRED_PURPOSES) {
          try {
            await this.setup.resolveGeneral(companyId, fs.defaultBusinessGroup, g.code, purpose, businessDate());
          } catch {
            missing.push(PURPOSE_WORDS[purpose]);
          }
        }
        if (missing.length > 0) {
          throw new SettingsError(`The group ${g.code} has no account yet for ${missing.join(', ')}. Add them under Finance, Posting setup, then try again.`, 'INVALID');
        }
      }
    }
    await this.db.transaction(async (tx) => {
      const done = await tx
        .update(products)
        .set({ productPostingGroupId: chosen?.id ?? null })
        .where(and(eq(products.id, productId), sql`${products.deletedAt} IS NULL`))
        .returning({ id: products.id });
      if (done.length === 0) throw new SettingsError(NOT_FOUND, 'NOT_FOUND');
      await this.decisionLog.record(
        {
          companyId,
          subject: { type: 'product', id: productId },
          action: 'item.posting_group_changed',
          actor: { type: 'user', id: actor },
          from: before.group?.code ?? '',
          to: chosen?.code ?? '',
        },
        tx,
      );
    });
    return await this.view(companyId, productId);
  }
}
