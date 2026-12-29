import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';

import { has, required } from '@/lib/values';
import type { ProductWrite } from '@/types/index';
import { refundKit } from '@/server/domains/finance/refund-test-kit';

/**
 * Returns and cancellation of an invoiced order, against a real database:
 * only what left the store can come back, the credit note follows the return and the approval, and an order nothing has left
 * is cancelled by crediting its whole invoice.
 */
describe.skipIf(!has(process.env.TEST_DATABASE_URL))(
  'returns and cancelling an invoiced order (database)',
  () => {
    const k = refundKit('RET');
    const tag = randomUUID().slice(0, 6).toUpperCase();
    let productId: string;
    let seq = 0;

    beforeAll(async () => {
      const { CatalogService } = await import('@/server/domains/catalog/service');
      const itemTypeId = `it_ret_${tag}`;
      await k.db
        .insert(k.schema.itemTypes)
        .values({ id: itemTypeId, code: Math.floor(Math.random() * 1e9), name: itemTypeId });
      const write: ProductWrite = {
        sku: `RT${tag}`,
        stockCode: `RS${tag}`,
        name: `Widget ${tag}`,
        slug: `widget-${randomUUID()}`,
        description: '',
        category: '',
        itemTypeId,
        itemTypeName: '',
        itemTypeCode: 0,
        isSellable: true,
        price: 100,
        costPrice: 60,
        taxRate: 0,
        isTaxInclusive: true,
        stockQuantity: 500,
        lowStockThreshold: 0,
        isActive: true,
        imageUrl: '',
        rating: 0,
        reviewCount: 0,
        tags: [],
      };
      productId = (await CatalogService.createProduct(write)).id;
    });

    /** An invoiced order of `qty` widgets at 100, of which `issued` have left the store. */
    async function invoiced(qty: number, issued: number, status = 'processing') {
      seq += 1;
      const id = `ret_${tag}_${seq}`;
      const [cust] = await k.db
        .insert(k.schema.customers)
        .values({
          companyId: k.companyId,
          number: `RT${tag}${seq}`,
          name: `Return customer ${seq}`,
          phone: `0722${String(200000 + seq)}`,
          accountType: 'cash',
          creditLimit: '0',
        })
        .returning();
      const total = qty * 100;
      await k.db
        .execute(sql`INSERT INTO orders (currency, id, order_number, user_id, branch_id, customer_name, customer_email, customer_phone, shipping_address, subtotal, tax, shipping_fee, total_amount, payment_method, trade_customer_id, status)
      VALUES ('KES', ${id}, ${`RTO-${tag}-${seq}`}, 'u', ${k.branchId}::uuid, 'n', 'e@x.io', '1', '{"street":"s","city":"c","countyOrState":"x","country":"k"}'::jsonb, ${total}, 0, 0, ${total}, 'cash', ${cust.id}::uuid, ${status})`);
      await k.db.insert(k.schema.orderItems).values({
        orderId: id,
        productId,
        productName: 'Widget',
        sku: 'W',
        quantity: qty,
        unitPrice: '100.00',
        totalPrice: total.toFixed(2),
        imageUrl: '',
        unitCost: '60.0000',
      });
      if (issued > 0) {
        await k.db.insert(k.schema.inventoryMovements).values({
          id: `mv_${randomUUID()}`,
          productId,
          productName: 'Widget',
          changeAmount: -issued,
          previousStock: 100,
          newStock: 100 - issued,
          changeType: 'order_fulfillment',
          referenceId: id,
        });
      }
      await k.db.insert(k.schema.invoiceDocuments).values({
        orderId: id,
        orderNumber: `RTO-${tag}-${seq}`,
        invoiceNumber: `RTI-${tag}-${seq}`,
        documentType: 'tax_invoice',
        customerEmail: 'e@x.io',
        customerName: 'n',
        currency: 'KES',
        subtotal: String(total),
        tax: '0',
        shippingFee: '0',
        totalAmount: String(total),
        pdfStorageKey: 'x.pdf',
        emailStatus: 'not_sent',
        meta: {},
      });
      return id;
    }

    const startReturn = (orderId: string, quantity: number, reason = 'changed_mind') =>
      k.c.returnRequests.startForStaff(k.companyId, k.requester, {
        orderId,
        lines: [{ productId, quantity }],
        reason,
        note: '',
      });
    const requestsOf = (orderId: string) =>
      k.db
        .select()
        .from(k.schema.returnRequests)
        .where(eq(k.schema.returnRequests.orderId, orderId));
    const statusOf = async (orderId: string) =>
      required(
        (
          await k.db
            .select({ s: k.schema.orders.status })
            .from(k.schema.orders)
            .where(eq(k.schema.orders.id, orderId))
        )[0],
      ).s;
    const stagesOf = async (orderId: string) =>
      (
        await k.db
          .select({ stage: k.schema.orderStageEvents.stage })
          .from(k.schema.orderStageEvents)
          .where(eq(k.schema.orderStageEvents.orderId, orderId))
      ).map((e) => e.stage);

    const rule = (mode: 'on_acceptance' | 'when_goods_counted') =>
      k.fin.setup.setReturnCreditRule(k.ctx, mode);

    describe('what can come back', () => {
      beforeAll(async () => await rule('on_acceptance'));

      it('is what left the store and has not been credited', async () => {
        const id = await invoiced(10, 6);
        const view = await k.c.creditNotes.creditableForOrder(id);
        expect(
          view.lines.map((l) => [l.soldQuantity, l.issuedQuantity, l.returnableQuantity]),
        ).toEqual([[10, 6, 6]]);
        const form = await k.c.returnRequests.formFor(id, 'staff');
        expect(form.eligible).toBe(true);
        expect(form.lines.map((l) => l.remaining)).toEqual([6]);
      });

      it('refuses more than left the store, whatever the page sent', async () => {
        const id = await invoiced(10, 6);
        await expect(startReturn(id, 7)).rejects.toThrow(/at most 6/);
        expect(
          await requestsOf(id).then((r) => r.filter((x) => x.status !== 'cancelled')),
        ).toHaveLength(0);
      });

      it('offers nothing on an order that has not left the store, and says to cancel it', async () => {
        const id = await invoiced(5, 0);
        const staff = await k.c.returnRequests.formFor(id, 'staff');
        expect(staff.eligible).toBe(false);
        expect(staff.why).toMatch(/Cancel the order/);
        const customer = await k.c.returnRequests.formFor(id, 'customer');
        expect(customer.why).toMatch(/reached you/);
        await expect(startReturn(id, 1)).rejects.toThrow();
      });

      it('counts an order that is shipped or delivered as gone out, even with no stock record of its own', async () => {
        for (const status of ['shipped', 'delivered']) {
          const id = await invoiced(4, 0, status);
          const form = await k.c.returnRequests.formFor(id, 'customer');
          expect(form.eligible).toBe(true);
          expect(form.lines.map((l) => l.remaining)).toEqual([4]);
        }
        const notYet = await invoiced(4, 0, 'processing');
        expect((await k.c.returnRequests.formFor(notYet, 'customer')).eligible).toBe(false);
      });

      it('does not offer the same goods twice after a return', async () => {
        const id = await invoiced(10, 10);
        const made = await startReturn(id, 4);
        expect(made.status).toBe('issued');
        const form = await k.c.returnRequests.formFor(id, 'staff');
        expect(form.lines.map((l) => l.remaining)).toEqual([6]);
        await expect(startReturn(id, 7)).rejects.toThrow(/at most 6/);
      });
    });

    describe('a return started by staff', () => {
      beforeAll(async () => await rule('on_acceptance'));

      it('is accepted at once: the request keeps its credit note, the goods are expected back, and the order says so', async () => {
        const id = await invoiced(10, 10);
        const made = await startReturn(id, 3);
        expect(made.status).toBe('issued');
        const [req] = await requestsOf(id);
        expect(req?.status).toBe('approved');
        expect(req?.origin).toBe('staff');
        expect(req?.creditNoteId).not.toBeNull();
        const [cn] = await k.db
          .select()
          .from(k.schema.creditNotes)
          .where(eq(k.schema.creditNotes.sourceId, id));
        expect(Number(cn?.totalAmount)).toBe(300);
        const [receipt] = await k.db
          .select()
          .from(k.schema.returnReceipts)
          .where(eq(k.schema.returnReceipts.orderId, id));
        expect(receipt?.status).toBe('awaiting_goods');
        expect(await stagesOf(id)).toContain('credit_note_issued');
      });

      it('records the goods coming back on the order when they are counted in', async () => {
        const id = await invoiced(4, 4);
        await startReturn(id, 2);
        const [receipt] = await k.db
          .select()
          .from(k.schema.returnReceipts)
          .where(eq(k.schema.returnReceipts.orderId, id));
        const [line] = await k.db
          .select()
          .from(k.schema.returnReceiptLines)
          .where(eq(k.schema.returnReceiptLines.receiptId, required(receipt).id));
        await k.c.returns.confirm(
          {
            companyId: k.companyId,
            actorId: k.boss,
            origin: { surface: 'test', action: 'confirm' },
          },
          required(receipt).id,
          [
            {
              lineId: required(line).id,
              quantity: 2,
              condition: 'good',
              disposition: 'return_to_stock',
            },
          ],
        );
        expect(await stagesOf(id)).toContain('stock_returned');
      });
    });

    describe('what the order shows beside its status', () => {
      beforeAll(async () => await rule('on_acceptance'));

      it('is partly returned after some goods are credited back, and returned after all of them', async () => {
        const { returnStates } = await import('@/server/domains/orders/order-standing');
        const id = await invoiced(10, 10);
        expect((await returnStates(k.db, [id])).get(id)).toBeUndefined();
        await startReturn(id, 4);
        expect((await returnStates(k.db, [id])).get(id)).toBe('partly_returned');
        await startReturn(id, 6);
        expect((await returnStates(k.db, [id])).get(id)).toBe('returned');
      });

      it('is read for many orders at once, and only the returned ones appear', async () => {
        const { returnStates } = await import('@/server/domains/orders/order-standing');
        const [a, b, c] = [await invoiced(4, 4), await invoiced(4, 4), await invoiced(4, 4)];
        await startReturn(a, 4);
        await startReturn(b, 1);
        const states = await returnStates(k.db, [a, b, c]);
        expect([...states.entries()].sort()).toEqual(
          [
            [a, 'returned'],
            [b, 'partly_returned'],
          ].sort(),
        );
      });

      it('does not count a price correction, and a cancelled order is not returned', async () => {
        const { returnStates } = await import('@/server/domains/orders/order-standing');
        const priced = await invoiced(5, 5);
        await k.c.creditNotes.issueForOrder({
          orderId: priced,
          lines: [{ productId, quantity: 1 }],
          reason: { code: 'pricing_error' },
          issuedBy: k.requester,
        });
        expect((await returnStates(k.db, [priced])).get(priced)).toBeUndefined();
        const cancelled = await invoiced(5, 0);
        const { cancelInvoicedOrder } = await import('@/server/domains/orders/cancel-invoiced');
        await cancelInvoicedOrder(cancelled, 'Customer changed their mind', k.requester);
        expect((await returnStates(k.db, [cancelled])).get(cancelled)).toBeUndefined();
      });

      it('says money is owed back, where it waits and what the wallet already took', async () => {
        const { owedBackForNotes } = await import('@/server/domains/orders/order-standing');
        const { orderId, cn } = await k.owed(1);
        expect(await owedBackForNotes(k.db, [cn.id])).toMatch(
          /^KES 580\.00 of this credit is money the customer already paid/,
        );
        await k.db
          .update(k.schema.creditNoteAccounting)
          .set({ excess: '250.00', applied: '330.00' })
          .where(eq(k.schema.creditNoteAccounting.creditNoteId, cn.id));
        expect(await owedBackForNotes(k.db, [cn.id])).toBe(
          'KES 250.00 of this credit is money the customer already paid. Settle it under Credit note excess.',
        );
        await k.db.insert(k.schema.creditNoteResolutions).values({
          companyId: k.companyId,
          creditNoteId: cn.id,
          kind: 'wallet',
          amount: '100.00',
          actorType: 'user',
          actorId: k.boss,
        });
        expect(await owedBackForNotes(k.db, [cn.id])).toBe(
          "KES 100.00 of this credit was put in the customer's wallet. KES 150.00 of this credit is money the customer already paid. Settle it under Credit note excess.",
        );
        const { owedBackFor } = await import('@/server/domains/orders/order-standing');
        expect(await owedBackFor(k.db, orderId)).toMatch(/Credit note excess/);
      });
    });

    describe('a credit note that needs approval', () => {
      beforeAll(async () => await rule('on_acceptance'));

      it('keeps the request waiting for it, blocks a second accept, and is accepted when approved', async () => {
        await k.workflow('credit_note.requested', k.boss, {
          op: 'eq',
          field: 'reasonCode',
          value: 'damaged_goods',
        });
        const id = await invoiced(5, 5);
        const made = await startReturn(id, 2, 'damaged');
        expect(made.status).toBe('pending_approval');
        const [waiting] = await requestsOf(id);
        expect(waiting?.status).toBe('awaiting_approval');
        await expect(
          k.c.returnRequests.approve(k.companyId, k.requester, required(waiting).id),
        ).rejects.toThrow(/decided already/);
        expect((await k.c.returnRequests.formFor(id, 'staff')).why).toMatch(/waiting for approval/);
        const parked = await k.db
          .select()
          .from(k.schema.approvalParkedActions)
          .where(sql`${k.schema.approvalParkedActions.payload}->>'orderId' = ${id}`);
        expect(parked).toHaveLength(1);

        const entry = await k.openEntry('credit_note', required(parked[0]).id);
        await k.approve(entry.id, k.boss);
        const [done] = await requestsOf(id);
        expect(done?.status).toBe('approved');
        expect(done?.creditNoteId).not.toBeNull();
      });

      it('declines the request when the approver refuses the credit', async () => {
        const id = await invoiced(5, 5);
        await startReturn(id, 1, 'faulty');
        const parked = await k.db
          .select()
          .from(k.schema.approvalParkedActions)
          .where(sql`${k.schema.approvalParkedActions.payload}->>'orderId' = ${id}`);
        const entry = await k.openEntry('credit_note', required(parked[0]).id);
        await k.withAfterCommit(k.db, (tx) =>
          k.c.approvals.reject(
            entry.id,
            k.boss,
            { reasonCode: 'POLICY_CHANGE', comment: 'Not approved' },
            tx,
          ),
        );
        const [req] = await requestsOf(id);
        expect(req?.status).toBe('declined');
        expect(req?.decisionNote).toMatch(/not approved/);
      });
    });

    describe('credited once the goods are counted in', () => {
      beforeAll(async () => await rule('when_goods_counted'));
      const actor = () => ({
        companyId: k.companyId,
        actorId: k.boss,
        origin: { surface: 'test', action: 'count' },
      });
      const receiptOf = async (orderId: string) =>
        required(
          (
            await k.db
              .select()
              .from(k.schema.returnReceipts)
              .where(eq(k.schema.returnReceipts.orderId, orderId))
          )[0],
        );
      const lineOf = async (receiptId: string) =>
        required(
          (
            await k.db
              .select()
              .from(k.schema.returnReceiptLines)
              .where(eq(k.schema.returnReceiptLines.receiptId, receiptId))
          )[0],
        );
      const notesOf = (orderId: string) =>
        k.db.select().from(k.schema.creditNotes).where(eq(k.schema.creditNotes.sourceId, orderId));
      const count = async (receiptId: string, quantity: number, by = k.boss) =>
        await k.c.returns.confirm({ ...actor(), actorId: by }, receiptId, [
          {
            lineId: (await lineOf(receiptId)).id,
            quantity,
            condition: 'good',
            disposition: 'return_to_stock',
          },
        ]);

      it('is the default, and only a valid rule can be saved', async () => {
        expect(await k.fin.setup.returnCreditTiming(k.companyId)).toBe('when_goods_counted');
        await expect(k.fin.setup.setReturnCreditRule(k.ctx, 'whenever' as never)).rejects.toThrow(
          /Choose when/,
        );
        const changes = await k.db
          .select()
          .from(k.schema.decisionLog)
          .where(
            sql`${k.schema.decisionLog.action} = 'finance.return_credit_rule_changed' AND ${k.schema.decisionLog.companyId} = ${k.companyId}::uuid`,
          );
        expect(changes.length).toBeGreaterThan(0);
      });

      it('accepting a return asks for the goods and raises no credit note yet', async () => {
        const id = await invoiced(10, 10);
        const made = await startReturn(id, 3);
        expect(made.status).toBe('awaiting_goods');
        expect(made.creditNoteNo).toBeNull();
        expect(await notesOf(id)).toHaveLength(0);
        const [req] = await requestsOf(id);
        expect(req?.status).toBe('awaiting_goods');
        const receipt = await receiptOf(id);
        expect(receipt.creditNoteId).toBeNull();
        expect(receipt.returnRequestId).toBe(req?.id);
        expect((await lineOf(receipt.id)).expectedQty).toBe(3);
        expect(await stagesOf(id)).not.toContain('credit_note_issued');
        expect((await k.c.returnRequests.formFor(id, 'staff')).why).toMatch(
          /waiting for its goods/,
        );
        await expect(startReturn(id, 1)).rejects.toThrow();
      });

      it('credits the customer when every item is counted in, for what arrived', async () => {
        const id = await invoiced(10, 10);
        await startReturn(id, 3);
        const receipt = await receiptOf(id);
        const done = await count(receipt.id, 3);
        expect(done.status).toBe('confirmed');
        expect(done.credit?.status).toBe('issued');
        const notes = await notesOf(id);
        expect(notes).toHaveLength(1);
        expect(Number(notes[0]?.totalAmount)).toBe(300);
        const [req] = await requestsOf(id);
        expect(req?.status).toBe('approved');
        expect(req?.creditNoteId).toBe(notes[0]?.id);
        expect((await receiptOf(id)).creditNoteId).toBe(notes[0]?.id);
        expect(await stagesOf(id)).toEqual(
          expect.arrayContaining(['stock_returned', 'credit_note_issued']),
        );
      });

      it('does not credit while the count is still partial, and credits only what came when it is closed short', async () => {
        const id = await invoiced(10, 10);
        await startReturn(id, 4);
        const receipt = await receiptOf(id);
        const first = await count(receipt.id, 3);
        expect(first.status).toBe('partially_confirmed');
        expect(first.credit).toBeUndefined();
        expect(await notesOf(id)).toHaveLength(0);
        const closed = await k.c.returns.close(actor(), receipt.id, {
          code: 'POLICY_CHANGE',
          text: 'The last one never came',
        });
        expect(closed?.status).toBe('issued');
        const notes = await notesOf(id);
        expect(notes).toHaveLength(1);
        expect(Number(notes[0]?.totalAmount)).toBe(300);
      });

      it('credits nothing when no goods came back, and the request says so', async () => {
        const id = await invoiced(10, 10);
        await startReturn(id, 2);
        const receipt = await receiptOf(id);
        const closed = await k.c.returns.close(actor(), receipt.id, {
          code: 'POLICY_CHANGE',
          text: 'Nothing arrived',
        });
        expect(closed?.status).toBe('nothing_received');
        expect(await notesOf(id)).toHaveLength(0);
        const [req] = await requestsOf(id);
        expect(req?.status).toBe('declined');
        expect(req?.decisionNote).toMatch(/nothing was credited/);
      });

      it('does not credit a return twice', async () => {
        const id = await invoiced(10, 10);
        await startReturn(id, 2);
        const receipt = await receiptOf(id);
        await count(receipt.id, 2);
        expect(
          await k.c.returnRequests.creditForReceipt(
            { companyId: k.companyId, actorId: k.boss },
            receipt.id,
          ),
        ).toBeNull();
        expect(await notesOf(id)).toHaveLength(1);
      });

      it('holds the credit for approval after the count, and credits it when approved', async () => {
        const id = await invoiced(5, 5);
        await startReturn(id, 2, 'faulty');
        const receipt = await receiptOf(id);
        const done = await count(receipt.id, 2, k.requester);
        expect(done.credit?.status).toBe('pending_approval');
        expect(await notesOf(id)).toHaveLength(0);
        const [waiting] = await requestsOf(id);
        expect(waiting?.status).toBe('awaiting_approval');
        const [parked] = await k.db
          .select()
          .from(k.schema.approvalParkedActions)
          .where(sql`${k.schema.approvalParkedActions.payload}->>'orderId' = ${id}`);
        const entry = await k.openEntry('credit_note', required(parked).id);
        await k.approve(entry.id, k.boss);
        const [approved] = await requestsOf(id);
        expect(approved?.status).toBe('approved');
        expect((await receiptOf(id)).creditNoteId).toBe(approved?.creditNoteId);
      });

      it('cannot ask for more goods back than went out', async () => {
        const id = await invoiced(10, 4);
        await expect(startReturn(id, 5)).rejects.toThrow(/at most 4/);
      });
    });

    describe('cancelling an invoiced order', () => {
      it('credits the whole invoice and cancels, when nothing has left the store', async () => {
        const id = await invoiced(5, 0);
        const { cancelInvoicedOrder } = await import('@/server/domains/orders/cancel-invoiced');
        const outcome = await cancelInvoicedOrder(id, 'Customer changed their mind', k.requester);
        expect(outcome.status).toBe('cancelled');
        expect(await statusOf(id)).toBe('cancelled');
        const notes = await k.db
          .select()
          .from(k.schema.creditNotes)
          .where(eq(k.schema.creditNotes.sourceId, id));
        expect(notes).toHaveLength(1);
        expect(Number(notes[0]?.totalAmount)).toBe(500);
        expect(notes[0]?.reasonCode).toBe('order_cancelled');
        expect(await stagesOf(id)).toEqual(
          expect.arrayContaining(['credit_note_issued', 'cancelled']),
        );
        const receipts = await k.db
          .select()
          .from(k.schema.returnReceipts)
          .where(eq(k.schema.returnReceipts.orderId, id));
        expect(receipts).toHaveLength(0);
      });

      it('is refused once any of it has left, and the order is left as it was', async () => {
        const id = await invoiced(5, 1);
        const { cancelInvoicedOrder } = await import('@/server/domains/orders/cancel-invoiced');
        await expect(cancelInvoicedOrder(id, 'No longer wanted', k.requester)).rejects.toThrow(
          /Return goods/,
        );
        expect(await statusOf(id)).toBe('processing');
        expect(
          await k.db
            .select()
            .from(k.schema.creditNotes)
            .where(eq(k.schema.creditNotes.sourceId, id)),
        ).toHaveLength(0);
      });

      it('cannot be got round by setting the status to cancelled', async () => {
        const { InventoryDomainService } = await import('@/server/domains/inventory/service');
        const out = await invoiced(5, 2);
        await expect(InventoryDomainService.updateOrderStatus(out, 'cancelled')).rejects.toThrow(
          /Return goods|reason/,
        );
        expect(await statusOf(out)).toBe('processing');
        const still = await invoiced(5, 0);
        await InventoryDomainService.updateOrderStatus(
          still,
          'cancelled',
          undefined,
          undefined,
          'Wrong order',
        );
        expect(await statusOf(still)).toBe('cancelled');
        expect(
          await k.db
            .select()
            .from(k.schema.creditNotes)
            .where(eq(k.schema.creditNotes.sourceId, still)),
        ).toHaveLength(1);
      });

      it('waits for the approval of the credit, and cancels when it is given', async () => {
        await k.workflow('credit_note.requested', k.boss, {
          op: 'eq',
          field: 'reasonCode',
          value: 'order_cancelled',
        });
        const id = await invoiced(5, 0);
        const { cancelInvoicedOrder, pendingCancellation } =
          await import('@/server/domains/orders/cancel-invoiced');
        const outcome = await cancelInvoicedOrder(id, 'Customer changed their mind', k.requester);
        expect(outcome.status).toBe('pending_approval');
        expect(await statusOf(id)).toBe('processing');
        expect(await pendingCancellation(id)).toBe(true);
        const { waitingCancellation } = await import('@/server/domains/orders/order-standing');
        expect(await waitingCancellation(k.db, id)).toMatch(
          /^Cancel order RTO-.* and credit KES 500\.00 to the customer\.$/,
        );
        await expect(cancelInvoicedOrder(id, 'Again', k.requester)).rejects.toThrow(
          /already waiting/,
        );

        const [parked] = await k.db
          .select()
          .from(k.schema.approvalParkedActions)
          .where(sql`${k.schema.approvalParkedActions.payload}->>'orderId' = ${id}`);
        const entry = await k.openEntry('credit_note', required(parked).id);
        await k.approve(entry.id, k.boss);
        expect(await statusOf(id)).toBe('cancelled');
        expect(
          await k.db
            .select()
            .from(k.schema.creditNotes)
            .where(eq(k.schema.creditNotes.sourceId, id)),
        ).toHaveLength(1);
        expect(await pendingCancellation(id)).toBe(false);
      });

      it('stays uncancelled when the approver refuses', async () => {
        const id = await invoiced(5, 0);
        const { cancelInvoicedOrder, pendingCancellation } =
          await import('@/server/domains/orders/cancel-invoiced');
        await cancelInvoicedOrder(id, 'Customer changed their mind', k.requester);
        const [parked] = await k.db
          .select()
          .from(k.schema.approvalParkedActions)
          .where(sql`${k.schema.approvalParkedActions.payload}->>'orderId' = ${id}`);
        const entry = await k.openEntry('credit_note', required(parked).id);
        await k.withAfterCommit(k.db, (tx) =>
          k.c.approvals.reject(
            entry.id,
            k.boss,
            { reasonCode: 'POLICY_CHANGE', comment: 'Not approved' },
            tx,
          ),
        );
        expect(await statusOf(id)).toBe('processing');
        expect(await pendingCancellation(id)).toBe(false);
        expect(
          await k.db
            .select()
            .from(k.schema.creditNotes)
            .where(eq(k.schema.creditNotes.sourceId, id)),
        ).toHaveLength(0);
      });

      it('is refused at approval time if goods left while it waited', async () => {
        const id = await invoiced(5, 0);
        const { cancelInvoicedOrder } = await import('@/server/domains/orders/cancel-invoiced');
        await cancelInvoicedOrder(id, 'Customer changed their mind', k.requester);
        await k.db.insert(k.schema.inventoryMovements).values({
          id: `mv_${randomUUID()}`,
          productId,
          productName: 'Widget',
          changeAmount: -2,
          previousStock: 100,
          newStock: 98,
          changeType: 'order_fulfillment',
          referenceId: id,
        });
        const [parked] = await k.db
          .select()
          .from(k.schema.approvalParkedActions)
          .where(sql`${k.schema.approvalParkedActions.payload}->>'orderId' = ${id}`);
        const entry = await k.openEntry('credit_note', required(parked).id);
        await expect(k.approve(entry.id, k.boss)).rejects.toThrow(/left the store/);
        expect(await statusOf(id)).toBe('processing');
      });
    });
  },
);
