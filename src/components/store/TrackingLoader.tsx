'use client';

import { Tell } from '@/components/feedback/Tell';
import { use, type ReactNode } from 'react';
import type { TrackedOrder } from '@/lib/tracking-view';
import { TrackingView } from './TrackingView';

/** Reads the order's tracking data as it arrives, so the page itself is not held up by it. */
export function TrackingLoader({ order, heading, token }: { order: Promise<TrackedOrder | null>; heading?: ReactNode; token?: string }) {
  const found = use(order);
  if (found === null) {
    return (
      <Tell kind="error" title="This order could not be found." />
    );
  }
  return <TrackingView order={found} heading={heading} token={token} />;
}
