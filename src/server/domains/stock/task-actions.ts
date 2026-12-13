'use server';

import { requirePermission } from '@/server/domains/access-control/guard';
import type { PermissionKey } from '@/server/domains/access-control/permissions';
import { getContainer } from '@/server/di/container';
import { isTaskKind, type TaskKind } from '@/lib/bins-tasks';
import { idOf, objectOf, runStock } from './action-support';
import { StockError } from './errors';

const PATHS = ['/admin/inventory/tasks', '/warehouse'];

/** What a person needs to do the jobs of each kind of list. */
const DOING: Record<TaskKind, PermissionKey> = {
  put_away: 'stock:bins_putaway',
  pick: 'stock:bins_pick',
  replenish: 'stock:bins_move',
  move: 'stock:bins_move',
  count: 'stock:count',
};

/** The lists, newest and most urgent first, narrowed by kind, state, place or person. For the supervisor's board. */
export async function taskListsPageAction(input: unknown) {
  return await runStock('stock:bins_view', async (ctx) => {
    const i = objectOf(input);
    return await getContainer().stockTasks.page(ctx.companyId, {
      ...(typeof i.kind === 'string' && isTaskKind(i.kind) ? { kind: i.kind } : {}),
      ...(typeof i.state === 'string' ? { state: i.state } : {}),
      ...(typeof i.locationId === 'string' && i.locationId !== '' ? { locationId: idOf(i.locationId, 'location') } : {}),
      ...(typeof i.assigneeUserId === 'string' ? { assigneeUserId: i.assigneeUserId.slice(0, 100) } : {}),
      cursor: typeof i.cursor === 'string' ? i.cursor : null,
    });
  });
}

/** The lists given to the person asking, and the ones nobody has taken yet, for the warehouse phone. */
export async function myTaskListsAction() {
  return await runStock('stock:bins_view', async (ctx) => {
    const svc = getContainer().stockTasks;
    const mine = await svc.page(ctx.companyId, { state: 'active', assigneeUserId: ctx.userId, limit: 50 });
    const open = await svc.page(ctx.companyId, { state: 'open', limit: 50 });
    return { mine: mine.rows, open: open.rows.filter((r) => r.assigneeUserId === null) };
  });
}

export async function taskListAction(id: unknown) {
  return await runStock('stock:bins_view', async (ctx) => ({ list: await getContainer().stockTasks.get(ctx.companyId, idOf(id, 'list')) }));
}

/** Makes the put-away list for what is waiting in the receiving bin (or the unassigned bin). Nothing is made when nothing waits. */
export async function makePutAwayListAction(locationId: unknown, input: unknown) {
  return await runStock(
    'stock:tasks_manage',
    async (ctx) => {
      const i = objectOf(input);
      const made = await getContainer().stockTasks.createPutAwayList(ctx.companyId, idOf(locationId, 'location'), ctx.userId, {
        ...(Array.isArray(i.productIds) ? { productIds: i.productIds.filter((x): x is string => typeof x === 'string').slice(0, 200) } : {}),
      });
      return { list: made };
    },
    PATHS,
  );
}

export async function makeMoveListAction(locationId: unknown, input: unknown) {
  return await runStock(
    'stock:tasks_manage',
    async (ctx) => {
      const i = objectOf(input);
      const lines = Array.isArray(i.moves) ? i.moves : [];
      const moves = lines.map((raw) => {
        const r = objectOf(raw);
        return {
          productId: typeof r.productId === 'string' ? r.productId : '',
          lotId: typeof r.lotId === 'string' && r.lotId !== '' ? idOf(r.lotId, 'batch') : null,
          fromBinId: idOf(r.fromBinId, 'bin'),
          toBinId: idOf(r.toBinId, 'bin'),
          quantity: Number(r.quantity),
        };
      });
      if (moves.some((m) => m.productId === '')) throw new StockError('Choose the product on each line.', 'BAD_INPUT');
      return await getContainer().stockTasks.createMoveList(ctx.companyId, idOf(locationId, 'location'), ctx.userId, moves, typeof i.note === 'string' ? i.note.slice(0, 300) : '');
    },
    PATHS,
  );
}

/** Makes the pick list for a sales order: its held stock is covered from the bins by the removal rule and held for the pick. */
export async function makeOrderPickListAction(orderId: unknown) {
  return await runStock(
    'stock:tasks_manage',
    async (ctx) => await getContainer().stockPicking.createForOrder(ctx.companyId, typeof orderId === 'string' ? orderId : '', ctx.userId),
    PATHS,
  );
}

/** Confirms one job. The permission needed depends on the kind of list it is on. */
export async function confirmTaskAction(taskId: unknown, input: unknown) {
  return await runStock(
    'stock:bins_view',
    async (ctx) => {
      const id = idOf(taskId, 'job');
      const kind = await getContainer().stockTasks.kindOfTask(ctx.companyId, id);
      await requirePermission(DOING[kind]);
      const i = objectOf(input);
      return await getContainer().stockTasks.confirm(ctx.companyId, ctx.userId, { taskId: id, quantity: i.quantity, toBinId: i.toBinId, overrideReason: i.overrideReason, shortReason: i.shortReason, deviceTime: i.deviceTime, clientKey: i.clientKey });
    },
    PATHS,
  );
}

export async function skipTaskAction(taskId: unknown, reason: unknown) {
  return await runStock(
    'stock:tasks_manage',
    async (ctx) => {
      await getContainer().stockTasks.skip(ctx.companyId, ctx.userId, idOf(taskId, 'job'), reason);
      return { done: true };
    },
    PATHS,
  );
}

export async function assignTaskListAction(listId: unknown, assigneeUserId: unknown, version: unknown) {
  return await runStock(
    'stock:tasks_manage',
    async (ctx) => {
      await getContainer().stockTasks.assign(ctx.companyId, ctx.userId, idOf(listId, 'list'), typeof assigneeUserId === 'string' && assigneeUserId !== '' ? assigneeUserId.slice(0, 100) : null, typeof version === 'number' ? version : undefined);
      return { done: true };
    },
    PATHS,
  );
}

/** A person takes an open list for themselves. */
export async function takeTaskListAction(listId: unknown) {
  return await runStock(
    'stock:bins_view',
    async (ctx) => {
      const id = idOf(listId, 'list');
      const list = await getContainer().stockTasks.get(ctx.companyId, id);
      await requirePermission(DOING[list.kind]);
      if (list.assigneeUserId !== null && list.assigneeUserId !== ctx.userId) throw new StockError(`${list.assigneeName ?? 'Someone else'} already has this list.`, 'TAKEN');
      await getContainer().stockTasks.assign(ctx.companyId, ctx.userId, id, ctx.userId);
      return { done: true };
    },
    PATHS,
  );
}

export async function setTaskListPriorityAction(listId: unknown, priority: unknown) {
  return await runStock(
    'stock:tasks_manage',
    async (ctx) => {
      await getContainer().stockTasks.setPriority(ctx.companyId, ctx.userId, idOf(listId, 'list'), priority);
      return { done: true };
    },
    PATHS,
  );
}

export async function cancelTaskListAction(listId: unknown, reason: unknown) {
  return await runStock(
    'stock:tasks_manage',
    async (ctx) => {
      await getContainer().stockTasks.cancel(ctx.companyId, ctx.userId, idOf(listId, 'list'), reason);
      return { done: true };
    },
    PATHS,
  );
}

/** Every pick face with its level and whether it is due for a refill. */
export async function pickFaceLevelsAction(input: unknown) {
  return await runStock('stock:bins_view', async (ctx) => {
    const i = objectOf(input);
    return { faces: await getContainer().stockReplenishment.faces(ctx.companyId, { ...(typeof i.locationId === 'string' && i.locationId !== '' ? { locationId: idOf(i.locationId, 'location') } : {}), dueOnly: i.dueOnly === true }) };
  });
}

/** Makes the refill list for the faces that are due, in one place or everywhere. Running it twice makes no second list. */
export async function refillPickFacesAction(input: unknown) {
  return await runStock(
    'stock:tasks_manage',
    async (ctx) => {
      const i = objectOf(input);
      return await getContainer().stockReplenishment.scan(ctx.companyId, ctx.userId, {
        ...(typeof i.locationId === 'string' && i.locationId !== '' ? { locationId: idOf(i.locationId, 'location') } : {}),
        ...(typeof i.productId === 'string' && i.productId !== '' ? { productId: i.productId.slice(0, 100) } : {}),
      });
    },
    PATHS,
  );
}

/** The pick list for a transfer about to be sent: the stock is held in its bins and the jobs are put in walking order. Only where the place sends from job lists. */
export async function makeTransferPickListAction(documentId: unknown) {
  return await runStock(
    'stock:transfer_ship',
    async (ctx) => {
      const made = await getContainer().stockPicking.createForTransfer(ctx.companyId, idOf(documentId, 'transfer'), ctx.userId);
      return { lists: made === null ? [] : made.lists.map((l) => ({ id: l.id, number: l.number, tasks: l.tasks, short: l.short.length })) };
    },
    PATHS,
  );
}
