'use server';

import { readOrderView } from '@/lib/vendor-lists';
import { getContainer } from '@/server/di/container';
import { portal } from './portal-runner';
import { ProfileError } from './profile-service';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const idOf = (value: unknown): string => {
  if (typeof value !== 'string' || !UUID.test(value)) throw new ProfileError('NOT_FOUND', 'That order does not exist.');
  return value;
};

export async function vendorOrdersAction(filter: { view?: string; search?: string; before?: { sentAt: string; id: string } | null } = {}) {
  return await portal('po_list', async (me) => {
    const before = filter.before !== undefined && filter.before !== null && typeof filter.before === 'object' && UUID.test(filter.before.id) && filter.before.sentAt.length <= 40 ? { sentAt: filter.before.sentAt, id: filter.before.id } : null;
    return await getContainer().poPortal.list(me.vendorId, before, 50, { view: readOrderView(filter.view), search: typeof filter.search === 'string' ? filter.search.slice(0, 80) : undefined });
  });
}

export async function vendorOrderAction(poId: string) {
  return await portal('po_view', async (me) => await getContainer().poPortal.load(me, idOf(poId)));
}

export async function confirmOrderAction(poId: string) {
  return await portal('po_confirm', async (me) => {
    await getContainer().poPortal.confirm(me, idOf(poId), me.companyId);
  });
}

const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.slice(0, max) : '');

/** The vendor tells us what is on its way against an order. Only an owner or a sales person of the vendor may. */
export async function declareShipmentAction(poId: string, input: unknown) {
  return await portal('po_ship', async (me) => {
    if (me.portalRole !== 'owner' && me.portalRole !== 'sales') throw new ProfileError('NOT_ALLOWED', 'Only the owner or a sales person of your business can tell us about a delivery.');
    const i = typeof input === 'object' && input !== null ? (input as Record<string, unknown>) : {};
    const lines = (Array.isArray(i.lines) ? i.lines.slice(0, 200) : []).map((x) => {
      const l = typeof x === 'object' && x !== null ? (x as Record<string, unknown>) : {};
      return { poLineId: idOf(l.poLineId), quantity: text(l.quantity, 20), lotCode: text(l.lotCode, 40), expiresOn: text(l.expiresOn, 12) };
    });
    return await getContainer().asns.declare(me, idOf(poId), { deliveryNoteNo: text(i.deliveryNoteNo, 80), shipsOn: text(i.shipsOn, 12), expectedOn: text(i.expectedOn, 12), vehicle: text(i.vehicle, 80), notes: text(i.notes, 1000), lines });
  });
}

export async function cancelShipmentAction(asnId: string) {
  return await portal('po_ship_cancel', async (me) => {
    await getContainer().asns.cancel(me, idOf(asnId));
  });
}
