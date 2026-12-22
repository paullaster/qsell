import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { poAsnLines, poAsns, purchaseOrderLines, purchaseOrders } from '@/server/db/drizzle/schema';
import { has, trimToNull } from '@/lib/values';
import { isUniqueViolation } from '@/server/domains/settings/errors';
import { ProfileError, type PortalActor } from './profile-service';

type Tx = Parameters<Parameters<DrizzleDb['transaction']>[0]>[0];
const RECEIVABLE = ['sent', 'confirmed', 'partially_received'];
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const QTY = /^\d{1,11}(\.\d{1,3})?$/;

export interface AsnInput {
  deliveryNoteNo: string;
  shipsOn: string;
  expectedOn: string;
  vehicle: string;
  notes: string;
  lines: { poLineId: string; quantity: string; lotCode: string; expiresOn: string }[];
}

/**
 * What a vendor says is on its way against an order, before it arrives: its delivery note number, the vehicle, and how much of each line.
 * It is a claim, never stock: the person at the dock still counts what arrives. It saves typing, and shows the buyer what is coming.
 */
export class AsnService {
  constructor(private readonly db: DrizzleDb) {}

  async declare(actor: PortalActor, poId: string, input: AsnInput): Promise<{ id: string }> {
    const note = input.deliveryNoteNo.trim();
    if (note.length < 1 || note.length > 60) throw new ProfileError('INVALID', 'Write the number printed on your delivery note.');
    for (const d of [input.shipsOn, input.expectedOn]) if (d.trim() !== '' && !DATE.test(d.trim())) throw new ProfileError('INVALID', 'Dates are written like 2026-12-31.');
    const lines = input.lines.filter((l) => l.quantity.trim() !== '');
    if (lines.length === 0) throw new ProfileError('INVALID', 'Say how much of at least one line is on its way.');
    for (const l of lines) {
      if (!QTY.test(l.quantity.trim()) || Number(l.quantity) <= 0) throw new ProfileError('INVALID', 'Quantities are numbers above zero, like 12 or 2.5.');
      if (l.expiresOn.trim() !== '' && !DATE.test(l.expiresOn.trim())) throw new ProfileError('INVALID', 'Expiry dates are written like 2026-12-31.');
    }
    if (new Set(lines.map((l) => l.poLineId)).size !== lines.length) throw new ProfileError('INVALID', 'A line is listed once.');
    try {
      return await this.db.transaction(async (tx) => {
        const [po] = await tx.select().from(purchaseOrders).where(and(eq(purchaseOrders.id, poId), eq(purchaseOrders.vendorId, actor.vendorId)));
        if (po === undefined) throw new ProfileError('NOT_FOUND', 'That order does not exist.');
        if (!RECEIVABLE.includes(po.status)) throw new ProfileError('NOT_RECEIVABLE', 'This order is not waiting for goods.');
        const orderLines = await tx.select().from(purchaseOrderLines).where(eq(purchaseOrderLines.poId, poId));
        for (const l of lines) {
          const ol = orderLines.find((o) => o.id === l.poLineId);
          if (ol === undefined) throw new ProfileError('NOT_FOUND', 'One of those lines is not on this order.');
          const toCome = Number(ol.quantity) - Number(ol.cancelledQuantity) - Number(ol.receivedQuantity);
          if (Number(l.quantity) > toCome + 1e-9) throw new ProfileError('INVALID', `“${ol.description}”: only ${String(Math.max(0, Math.round(toCome * 1000) / 1000))} is still to come on this order.`);
        }
        const [made] = await tx.insert(poAsns).values({ companyId: po.companyId, poId, vendorId: actor.vendorId, deliveryNoteNo: note, shipsOn: trimToNull(input.shipsOn), expectedOn: trimToNull(input.expectedOn), vehicle: trimToNull(input.vehicle)?.slice(0, 80) ?? null, notes: trimToNull(input.notes)?.slice(0, 1000) ?? null, createdBy: actor.userId }).returning({ id: poAsns.id });
        if (made === undefined) throw new ProfileError('NOT_SAVED', 'The notice could not be saved.');
        await tx.insert(poAsnLines).values(lines.map((l) => ({ asnId: made.id, poLineId: l.poLineId, quantity: l.quantity.trim(), lotCode: trimToNull(l.lotCode)?.slice(0, 40) ?? null, expiresOn: trimToNull(l.expiresOn) })));
        return { id: made.id };
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw new ProfileError('DUPLICATE', 'You already told us about this delivery note on this order. Cancel that notice first to change it.');
      throw error;
    }
  }

  async cancel(actor: PortalActor, asnId: string): Promise<void> {
    const done = await this.db.update(poAsns).set({ status: 'cancelled' }).where(and(eq(poAsns.id, asnId), eq(poAsns.vendorId, actor.vendorId), eq(poAsns.status, 'open'))).returning({ id: poAsns.id });
    if (done.length === 0) throw new ProfileError('NOT_FOUND', 'That notice is not open.');
  }

  /** The vendor's open notices for one of its orders. */
  async openForVendor(vendorId: string, poId: string) {
    const rows = await this.db.select().from(poAsns).where(and(eq(poAsns.vendorId, vendorId), eq(poAsns.poId, poId), eq(poAsns.status, 'open'))).orderBy(desc(poAsns.createdAt));
    return rows.map((a) => ({ id: a.id, deliveryNoteNo: a.deliveryNoteNo, expectedOn: a.expectedOn, shipsOn: a.shipsOn, vehicle: a.vehicle }));
  }

  /** Open notices of orders, for the people receiving: what each vendor says is coming, line by line. */
  async openForOrders(companyId: string, poIds: string[]) {
    if (poIds.length === 0) return new Map<string, { id: string; deliveryNoteNo: string; expectedOn: string | null; vehicle: string | null; lines: { poLineId: string; quantity: string; lotCode: string | null; expiresOn: string | null }[] }[]>();
    const heads = await this.db.select().from(poAsns).where(and(eq(poAsns.companyId, companyId), eq(poAsns.status, 'open'), inArray(poAsns.poId, poIds))).orderBy(asc(poAsns.createdAt));
    const lines = heads.length === 0 ? [] : await this.db.select().from(poAsnLines).where(inArray(poAsnLines.asnId, heads.map((h) => h.id)));
    const out = new Map<string, { id: string; deliveryNoteNo: string; expectedOn: string | null; vehicle: string | null; lines: { poLineId: string; quantity: string; lotCode: string | null; expiresOn: string | null }[] }[]>();
    for (const h of heads) out.set(h.poId, [...(out.get(h.poId) ?? []), { id: h.id, deliveryNoteNo: h.deliveryNoteNo, expectedOn: h.expectedOn, vehicle: h.vehicle, lines: lines.filter((l) => l.asnId === h.id).map((l) => ({ poLineId: l.poLineId, quantity: l.quantity, lotCode: l.lotCode, expiresOn: l.expiresOn })) }]);
    return out;
  }

  /** A note was posted with this delivery note number: the notice for it has arrived. Inside the posting's transaction. */
  async markReceived(tx: Tx, poId: string, deliveryNoteNo: string): Promise<void> {
    if (!has(deliveryNoteNo)) return;
    await tx.update(poAsns).set({ status: 'received' }).where(and(eq(poAsns.poId, poId), eq(poAsns.status, 'open'), sql`lower(${poAsns.deliveryNoteNo}) = lower(${deliveryNoteNo})`));
  }
}
