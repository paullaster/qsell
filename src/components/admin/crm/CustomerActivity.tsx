'use client';

import { ActivityDisclosure, type ActivityPage } from '@/components/ui/ActivityDisclosure';
import { useDate } from '@/components/business-time';
import { attempt } from '@/components/ui/screen-kit';
import { customerTimelineAction } from '@/server/domains/crm/actions';

/** What has happened with a customer, closed until opened. It is the last section of the customer's screen. */
export function CustomerActivity({ customerId }: { customerId: string }) {
  const date = useDate();
  const load = async (after: number | null): Promise<ActivityPage<number>> => {
    const r = await attempt(customerTimelineAction({ customerId, after }));
    if (!r.ok) return { ok: false, error: r.error };
    return {
      ok: true,
      next: r.data.next,
      items: r.data.rows.map((row) => ({
        id: String(row.seq),
        at: row.occurredAt,
        when: date(row.occurredAt),
        title: row.summary,
        tone: 'neutral',
        detail: row.reason,
        by: null,
      })),
    };
  };
  return (
    <ActivityDisclosure
      label="Customer history"
      empty="Nothing has been recorded for this customer yet."
      load={load}
    />
  );
}
