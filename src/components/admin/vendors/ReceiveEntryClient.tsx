'use client';

import { use } from 'react';
import type { openOrdersForReceivingAction, rgnAction } from '@/server/domains/vendors/rgn-actions';
import { RgnEditorClient } from './RgnEditorClient';
import { DeliveryWorksheetClient } from './DeliveryWorksheetClient';
import { ReceiveStartClient } from './ReceiveStartClient';

/** A delivery against an order opens the receiving form; without one, the orders waiting for goods are listed first. */
export function ReceiveEntryClient({ query, view, start, delivery }: { query: Promise<{ po?: string; item?: string; group?: string; pos?: string }>; view: ReturnType<typeof rgnAction> | Promise<null>; start: ReturnType<typeof openOrdersForReceivingAction> | Promise<null>; delivery: Promise<Awaited<ReturnType<typeof rgnAction>>[] | null> }) {
  const q = use(query);
  if (q.pos !== undefined && q.pos !== '') return <DeliveryWorksheetClient viewsPromise={delivery as Promise<Awaited<ReturnType<typeof rgnAction>>[]>} />;
  if (q.po !== undefined && q.po !== '') return <RgnEditorClient viewPromise={view as ReturnType<typeof rgnAction>} />;
  return <ReceiveStartClient firstPage={start as ReturnType<typeof openOrdersForReceivingAction>} itemId={q.item ?? ''} group={q.group ?? ''} />;
}
