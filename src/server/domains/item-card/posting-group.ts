import { and, eq, sql } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { financeSettings, productPostingGroups, products } from '@/server/db/drizzle/schema';
import type { DecisionLog } from '@/server/kernel/decision-log/service';
import type { PostingSetupService } from '@/server/domains/finance/posting-setup-service';
import type { PostingEngine } from '@/server/domains/finance/engine';
import { FinanceError } from '@/server/domains/finance/errors';
import { fromCents } from '@/server/domains/finance/domain/receivables';
import { randomUUID } from 'node:crypto';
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
    private readonly engine: PostingEngine,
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
      ...(await this.standing(companyId, productId)),
    };
  }

  /** Whether the change must wait, and what the item's stock is worth in the books (what a change of group moves). */
  private async standing(companyId: string, productId: string, w: Pick<DrizzleDb, 'execute' | 'select'> = this.db): Promise<{ lockedBecause: string | null; stockValueCents: number }> {
    const [fs] = await w.select({ live: financeSettings.inventoryGlGoLive }).from(financeSettings).where(eq(financeSettings.companyId, companyId));
    const stockInBooks = fs?.live !== null && fs?.live !== undefined;
    if (!stockInBooks) return { lockedBecause: null, stockValueCents: 0 };
    const [r] = [
      ...(await w.execute<Row>(sql`
        SELECT (SELECT ROUND(p.stock_quantity::numeric * p.cost_price * 100) FROM products p WHERE p.id = ${productId}) AS cents,
               (SELECT count(*) FROM finance_inventory_events WHERE company_id = ${companyId}::uuid AND product_id = ${productId} AND status IN ('pending', 'failed')) AS waiting`)),
    ];
    return { lockedBecause: lockReason({ stockInBooks, waitingChanges: Number(r?.waiting ?? 0) }), stockValueCents: Number(r?.cents ?? 0) };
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
      // The item is locked while its stock is read and moved, so nothing changes its stock between the two.
      await tx.execute(sql`SELECT 1 FROM products WHERE id = ${productId} FOR UPDATE`);
      const now = await this.standing(companyId, productId, tx);
      if (now.lockedBecause !== null) throw new SettingsError(now.lockedBecause, 'CONFLICT');
      if (fs !== undefined && now.stockValueCents !== 0) {
        const date = businessDate();
        const [from, to] = await Promise.all([
          this.setup.resolveGeneral(companyId, fs.defaultBusinessGroup, before.group?.code ?? fs.defaultProductGroup, 'inventory', date, tx),
          this.setup.resolveGeneral(companyId, fs.defaultBusinessGroup, chosen?.code ?? fs.defaultProductGroup, 'inventory', date, tx),
        ]).catch((error: unknown) => {
          throw new SettingsError(error instanceof Error ? error.message : 'The stock accounts are not set up.', 'INVALID');
        });
        if (from.accountId !== to.accountId) {
          const cents = now.stockValueCents;
          const amount = fromCents(Math.abs(cents));
          const label = `Stock of ${before.group?.code ?? fs.defaultProductGroup} moved to ${chosen?.code ?? fs.defaultProductGroup}`;
          try {
            await this.engine.post(
              {
                companyId,
                idempotencyKey: `item-posting-group:${productId}:${randomUUID()}`,
                postingDate: date,
                documentType: 'stock_reclassification',
                documentNo: `RECL-${productId.slice(-8).toUpperCase()}`,
                description: `${label}: ${productId}`,
                currency: fs.baseCurrency,
                rate: '1',
                rateSource: 'base',
                lines: [
                  { accountId: cents > 0 ? to.accountId : from.accountId, debit: amount, credit: '0', description: label },
                  { accountId: cents > 0 ? from.accountId : to.accountId, debit: '0', credit: amount, description: label },
                ],
                chainKey: 'general',
                origin: { surface: 'item-card/posting-group', action: 'reclassify' },
                source: { type: 'item_posting_group', id: productId },
                postedBy: 'engine',
              },
              { canPostSoftClosed: true, canPostControlAccounts: true },
              tx,
            );
          } catch (error) {
            if (error instanceof FinanceError) throw new SettingsError(error.message, 'CONFLICT');
            throw error;
          }
        }
      }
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
          inputs: { stockMovedCents: now.stockValueCents },
        },
        tx,
      );
    });
    return await this.view(companyId, productId);
  }
}
