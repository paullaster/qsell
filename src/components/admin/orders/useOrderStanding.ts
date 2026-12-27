'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { onOrdersChanged } from '@/lib/orders-changed';
import type { ReturnState } from '@/lib/order-standing';
import { orderStandingAction } from '@/server/domains/orders/actions';

export interface OrderStanding {
  returnState: ReturnState | null;
  /** The sentence about a cancellation that waits for approval, or null. */
  cancellationWaiting: string | null;
}

const NONE: OrderStanding = { returnState: null, cancellationWaiting: null };

/**
 * Whether goods on this order came back and whether a cancellation waits for approval, read from the server. It is read again when the
 * order changes (its status, or any change announced by a return, a credit note or a cancel), so the screen never shows a stale answer.
 */
export function useOrderStanding(orderId: string, status: string): OrderStanding {
  const [standing, setStanding] = useState<OrderStanding>(NONE);
  const current = useRef(orderId);

  const load = useCallback(async () => {
    const res = await orderStandingAction(orderId).catch(() => null);
    if (current.current !== orderId || res?.ok !== true) return;
    setStanding(res.data);
  }, [orderId]);

  useEffect(() => {
    current.current = orderId;
    void load();
  }, [load, orderId, status]);
  useEffect(() => onOrdersChanged(() => void load()), [load]);

  return standing;
}
