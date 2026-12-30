import type { VendorNotifier } from './notifier';
import { consumeStep, gateStep, recallStep, RecallRefused, requestStep } from '@/server/domains/controls/step-approval';
import { isRelaxed } from '@/server/domains/controls/controls';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { procurementCategories, users, vendorContractEvents, vendorContractLines, vendorContracts, vendors, type VendorContractRow } from '@/server/db/drizzle/schema';
import { has, trimToNull } from '@/lib/values';
import { checkContractHeader, type ContractHeaderForm, type ContractLineForm } from '@/lib/vendor-contract';
import { toCents } from '@/lib/vendor-payment';
import { businessDate } from '@/server/kernel/numbering/business-date';
import type { NumberSeriesService } from '@/server/kernel/numbering/service';
import { refusalText } from '@/lib/separation';
import { FinanceError, type FinanceContext } from '@/server/domains/finance/errors';
import { contractUsage } from './contract-support';
import { CONTRACT_CALL_MAX, ContractLinesService } from './contract-lines-service';

type Tx = Parameters<Parameters<DrizzleDb['transaction']>[0]>[0];

/**
 * Vendor contracts (blanket orders): agreed prices for a period, with a ceiling on quantity per line and on value. Approved by
 * another person, then immutable (the database refuses changes). Orders are called off by the order service, which counts what
 * has been used from the orders themselves.
 */
export class ContractService {
  constructor(
    private readonly db: DrizzleDb,
    private readonly numbering: NumberSeriesService,
    private readonly notify?: VendorNotifier,
  ) {}

  private async event(tx: Tx | DrizzleDb, ctx: FinanceContext, id: string, event: string, extra: { reason?: string | null; data?: Record<string, unknown> } = {}): Promise<void> {
    await tx.insert(vendorContractEvents).values({ contractId: id, event, reasonText: extra.reason ?? null, data: extra.data ?? {}, actorType: ctx.actor.type, actorId: ctx.actor.id });
  }

  async lock(tx: Tx, companyId: string, id: string): Promise<VendorContractRow> {
    const [c] = await tx.select().from(vendorContracts).where(and(eq(vendorContracts.companyId, companyId), eq(vendorContracts.id, id))).for('update');
    if (c === undefined) throw new FinanceError('NOT_FOUND', 'That contract does not exist.');
    return c;
  }

  /** The details of a contract only; its lines are written separately, a page at a time (`ContractLinesService`). */
  async saveHeader(ctx: FinanceContext, id: string | null, header: ContractHeaderForm): Promise<{ id: string }> {
    const first = Object.values(checkContractHeader(header))[0];
    if (has(first)) throw new FinanceError('INVALID', first);
    return await this.db.transaction(async (tx) => {
      const [v] = await tx.select({ status: vendors.status }).from(vendors).where(and(eq(vendors.companyId, ctx.companyId), eq(vendors.id, header.vendorId)));
      if (v === undefined || v.status === 'archived') throw new FinanceError('NOT_FOUND', 'That vendor does not exist or is archived.');
      const [cat] = await tx.select({ status: procurementCategories.status }).from(procurementCategories).where(and(eq(procurementCategories.companyId, ctx.companyId), eq(procurementCategories.id, header.categoryId)));
      if (cat === undefined || cat.status === 'archived') throw new FinanceError('NOT_FOUND', 'That category does not exist or is archived.');
      const values = { vendorId: header.vendorId, categoryId: header.categoryId, title: header.title.trim(), currency: header.currency.trim().toUpperCase(), validFrom: header.validFrom, validTo: header.validTo, maxValue: trimToNull(header.maxValue), terms: trimToNull(header.terms), updatedAt: new Date() };
      if (id === null) {
        const [made] = await tx.insert(vendorContracts).values({ companyId: ctx.companyId, createdBy: ctx.actor.id, ...values }).returning({ id: vendorContracts.id });
        if (made === undefined) throw new FinanceError('FAILED', 'The contract could not be saved.');
        await this.event(tx, ctx, made.id, 'created');
        return { id: made.id };
      }
      const c = await this.lock(tx, ctx.companyId, id);
      if (c.status !== 'draft') throw new FinanceError('NOT_DRAFT', 'Only a draft can be changed. An approved contract is replaced by a new one.');
      await tx.update(vendorContracts).set(values).where(eq(vendorContracts.id, id));
      return { id };
    });
  }

  /** The details and the lines in one go, for callers that have both (an import, a copy); the lines are checked and written in parts by the lines service. */
  async saveDraft(ctx: FinanceContext, id: string | null, header: ContractHeaderForm, lines: ContractLineForm[]): Promise<{ id: string }> {
    if (lines.length === 0) throw new FinanceError('INVALID', 'Add at least one line.');
    const saved = await this.saveHeader(ctx, id, header);
    const lineService = new ContractLinesService(this.db);
    if (id !== null) await lineService.remove(ctx, saved.id, { all: true });
    for (let i = 0; i < lines.length; i += CONTRACT_CALL_MAX) {
      const res = await lineService.upsert(ctx, saved.id, lines.slice(i, i + CONTRACT_CALL_MAX));
      if (!res.ok) {
        const first = res.problems[0];
        const index = first === undefined ? 0 : Number(first.key.replace('new-', '')) + i;
        throw new FinanceError('INVALID', `Line ${String(index + 1)}: ${first?.message ?? 'Check this line.'}`);
      }
    }
    return saved;
  }

  async submit(ctx: FinanceContext, id: string, now: Date = new Date()): Promise<void> {
    await this.submitDraft(ctx, id, now);
    // Where a workflow covers the approval, the approvers have it in their queue from this moment.
    await requestStep(this.db, { companyId: ctx.companyId, step: 'contract.approve', documentId: id, actorId: ctx.actor.id });
  }

  /** The writer takes it back to a draft, with nothing to explain, until the first approver has approved it. */
  async recall(ctx: FinanceContext, id: string, now: Date = new Date()): Promise<void> {
    await this.db.transaction(async (tx) => {
      const c = await this.lock(tx, ctx.companyId, id);
      if (c.status !== 'pending_approval') throw new FinanceError('WRONG_STATE', 'This contract is not waiting for approval.');
      if (c.createdBy !== ctx.actor.id) throw new FinanceError('NOT_YOURS', 'Only the person who sent the contract can recall it.');
      try {
        await recallStep(tx, { companyId: ctx.companyId, step: 'contract.approve', documentId: id, actorId: ctx.actor.id });
      } catch (error) {
        if (error instanceof RecallRefused) throw new FinanceError('ALREADY_STARTED', error.message);
        throw error;
      }
      await tx.update(vendorContracts).set({ status: 'draft', submittedAt: null, updatedAt: now }).where(eq(vendorContracts.id, id));
      await this.event(tx, ctx, id, 'recalled');
    });
  }

  private async submitDraft(ctx: FinanceContext, id: string, now: Date): Promise<void> {
    await this.db.transaction(async (tx) => {
      const c = await this.lock(tx, ctx.companyId, id);
      if (c.status !== 'draft') throw new FinanceError('NOT_DRAFT', 'Only a draft can be sent for approval.');
      if (c.createdBy !== ctx.actor.id) throw new FinanceError('NOT_YOURS', 'Only the person who wrote the contract sends it for approval.');
      const [counted] = await tx.select({ n: sql<number>`count(*)::int` }).from(vendorContractLines).where(eq(vendorContractLines.contractId, id));
      if ((counted?.n ?? 0) === 0) throw new FinanceError('INVALID', 'Add at least one line before sending the contract for approval.');
      await tx.update(vendorContracts).set({ status: 'pending_approval', submittedAt: now, rejectReason: null, updatedAt: now }).where(eq(vendorContracts.id, id));
      await this.event(tx, ctx, id, 'submitted');
    });
  }

  async approve(ctx: FinanceContext, id: string, now: Date = new Date()): Promise<{ number: string }> {
    const via = await gateStep(this.db, { companyId: ctx.companyId, step: 'contract.approve', documentId: id, actorId: ctx.actor.id }, (m) => new FinanceError('WAITING_APPROVAL', m));
    const done = await this.db.transaction(async (tx) => {
      const c = await this.lock(tx, ctx.companyId, id);
      if (c.status !== 'pending_approval') throw new FinanceError('WRONG_STATE', 'This contract is not waiting for approval.');
      if (c.createdBy === ctx.actor.id && via.state !== 'approved' && !(await isRelaxed(tx, ctx.companyId, 'contract_writer_approves'))) throw new FinanceError('FOUR_EYES', refusalText('wrote this contract', 'approve', 'purchasing'));
      await consumeStep(tx, via, ctx.actor.id);
      const number = (await this.numbering.assign('vendor_contract', { companyId: ctx.companyId, branchId: null, date: businessDate(now), document: { kind: 'vendor_contract', id } }, tx)).number;
      await tx.update(vendorContracts).set({ status: 'active', number, approvedBy: ctx.actor.id, approvedAt: now, updatedAt: now }).where(eq(vendorContracts.id, id));
      await this.event(tx, ctx, id, 'approved', { data: { number } });
      return { number, vendorId: c.vendorId, title: c.title, validFrom: c.validFrom, validTo: c.validTo };
    });
    await this.notify?.contractApproved(done.vendorId, done.number, done.title, done.validFrom, done.validTo);
    return { number: done.number };
  }

  async sendBack(ctx: FinanceContext, id: string, reason: string, now: Date = new Date()): Promise<void> {
    const text = trimToNull(reason);
    if (!has(text)) throw new FinanceError('NOTE_REQUIRED', 'Say why the contract is sent back.');
    await this.db.transaction(async (tx) => {
      const c = await this.lock(tx, ctx.companyId, id);
      if (c.status !== 'pending_approval') throw new FinanceError('WRONG_STATE', 'This contract is not waiting for approval.');
      if (c.createdBy === ctx.actor.id && !(await isRelaxed(tx, ctx.companyId, 'contract_writer_approves'))) throw new FinanceError('FOUR_EYES', refusalText('wrote this contract', 'decide', 'purchasing'));
      await tx.update(vendorContracts).set({ status: 'draft', rejectReason: text.slice(0, 500), updatedAt: now }).where(eq(vendorContracts.id, id));
      await this.event(tx, ctx, id, 'sent_back', { reason: text.slice(0, 500) });
    });
  }

  /** Ends a contract early (no more orders); orders already called off stand. */
  async close(ctx: FinanceContext, id: string, reason: string, now: Date = new Date()): Promise<void> {
    const text = trimToNull(reason);
    if (!has(text)) throw new FinanceError('NOTE_REQUIRED', 'Say why the contract is closed.');
    const ended = await this.db.transaction(async (tx) => {
      const c = await this.lock(tx, ctx.companyId, id);
      if (c.status !== 'active') throw new FinanceError('WRONG_STATE', 'Only a contract in force can be closed.');
      await tx.update(vendorContracts).set({ status: 'closed', closeReason: text.slice(0, 500), updatedAt: now }).where(eq(vendorContracts.id, id));
      await this.event(tx, ctx, id, 'closed', { reason: text.slice(0, 500) });
      return { vendorId: c.vendorId, number: c.number ?? '' };
    });
    await this.notify?.contractEnded(ended.vendorId, ended.number, text.slice(0, 500));
  }

  async cancel(ctx: FinanceContext, id: string, reason: string, now: Date = new Date()): Promise<void> {
    const text = trimToNull(reason);
    if (!has(text)) throw new FinanceError('NOTE_REQUIRED', 'Say why the contract is cancelled.');
    await this.db.transaction(async (tx) => {
      const c = await this.lock(tx, ctx.companyId, id);
      if (c.status !== 'draft' && c.status !== 'pending_approval') throw new FinanceError('WRONG_STATE', 'Only a draft or a contract waiting for approval can be cancelled. Close one that is in force.');
      await tx.update(vendorContracts).set({ status: 'cancelled', closeReason: text.slice(0, 500), updatedAt: now }).where(eq(vendorContracts.id, id));
      await this.event(tx, ctx, id, 'cancelled', { reason: text.slice(0, 500) });
    });
  }

  // ── reading ──────────────────────────────────────────────────────────────

  async list(companyId: string, f: { status?: string; vendorId?: string } = {}, limit = 100) {
    const rows = await this.db
      .select({ c: vendorContracts, vendor: vendors.legalName })
      .from(vendorContracts)
      .innerJoin(vendors, eq(vendors.id, vendorContracts.vendorId))
      .where(and(eq(vendorContracts.companyId, companyId), has(f.status) ? eq(vendorContracts.status, f.status as 'draft') : undefined, has(f.vendorId) ? eq(vendorContracts.vendorId, f.vendorId) : undefined))
      .orderBy(desc(vendorContracts.createdAt))
      .limit(Math.min(limit, 200));
    return rows.map(({ c, vendor }) => ({ id: c.id, number: c.number, status: c.status, title: c.title, vendor, vendorId: c.vendorId, currency: c.currency, validFrom: c.validFrom, validTo: c.validTo, maxValue: c.maxValue }));
  }

  async get(companyId: string, id: string) {
    const [head] = await this.db
      .select({ c: vendorContracts, vendor: vendors.legalName, category: procurementCategories.name })
      .from(vendorContracts)
      .innerJoin(vendors, eq(vendors.id, vendorContracts.vendorId))
      .innerJoin(procurementCategories, eq(procurementCategories.id, vendorContracts.categoryId))
      .where(and(eq(vendorContracts.companyId, companyId), eq(vendorContracts.id, id)));
    if (head === undefined) return null;
    const [[counted], events, used] = await Promise.all([
      this.db.select({ n: sql<number>`count(*)::int` }).from(vendorContractLines).where(eq(vendorContractLines.contractId, id)),
      this.db.select().from(vendorContractEvents).where(eq(vendorContractEvents.contractId, id)).orderBy(desc(vendorContractEvents.id)).limit(100),
      contractUsage(this.db, id),
    ]);
    const ids = [...new Set([head.c.createdBy, head.c.approvedBy, ...events.map((e) => e.actorId)].filter((x): x is string => x !== null && /^[0-9a-f-]{36}$/i.test(x)))];
    const names = new Map((ids.length === 0 ? [] : await this.db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, ids))).map((u) => [u.id, u.name]));
    const who = (x: string | null): string | null => (x === null ? null : (names.get(x) ?? 'Someone'));
    const { c } = head;
    return {
      contract: { id: c.id, number: c.number, status: c.status, title: c.title, vendorId: c.vendorId, categoryId: c.categoryId, currency: c.currency, validFrom: c.validFrom, validTo: c.validTo, maxValue: c.maxValue, terms: c.terms ?? '', createdBy: c.createdBy, rejectReason: c.rejectReason, closeReason: c.closeReason },
      vendor: head.vendor,
      category: head.category,
      /** How many lines it has; the lines themselves are read a page at a time. */
      lineCount: counted?.n ?? 0,
      usedValue: (used.valueCents / 100).toFixed(2),
      leftValue: c.maxValue === null ? null : (Math.max(0, toCents(c.maxValue) - used.valueCents) / 100).toFixed(2),
      createdName: who(c.createdBy),
      approvedName: who(c.approvedBy),
      events: events.map((e) => ({ id: e.id, event: e.event, reason: e.reasonText, at: e.createdAt.toISOString(), who: who(e.actorId) })),
    };
  }
}
