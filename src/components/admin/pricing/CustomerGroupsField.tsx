'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { customerGroupsOfAction } from '@/server/domains/pricing/actions';
import { Chip } from '@/components/ui/screen-kit';

type Loaded = Extract<Awaited<ReturnType<typeof customerGroupsOfAction>>, { ok: true }>['data'];

/**
 * The customer groups a customer is in, on their card. The one that sets their prices is marked. Who is in which group is changed under Pricing,
 * Customer groups, so this only shows it.
 */
export function CustomerGroupsField({ customerId }: { customerId: string }) {
  // Read after the card is on the screen: a server function may not be called while a page is first drawn.
  const [loaded, setLoaded] = useState<Awaited<ReturnType<typeof customerGroupsOfAction>> | null>(null);
  useEffect(() => {
    let live = true;
    void customerGroupsOfAction(customerId).then((r) => {
      if (live) setLoaded(r);
    });
    return () => {
      live = false;
    };
  }, [customerId]);
  if (loaded === null) return <p className="text-sm text-fg-muted">Loading the customer groups…</p>;
  return <Body loaded={loaded} />;
}

function Body({ loaded }: { loaded: Awaited<ReturnType<typeof customerGroupsOfAction>> }) {
  // Someone who may not see pricing sees nothing here, rather than a refusal on a form that is about something else.
  if (!loaded.ok) return null;
  const groups: Loaded = loaded.data;
  return (
    <div className="space-y-1.5" data-testid="customer-groups-field">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm text-fg-muted">Customer groups</span>
        {groups.length === 0 ? (
          <span className="text-sm text-fg-muted">Not in any group</span>
        ) : (
          groups.map((g) => (
            <span key={g.id} className="inline-flex items-center gap-1.5">
              <span className={g.isActive ? 'font-semibold text-fg-strong' : 'text-fg-muted line-through'}>{g.name}</span>
              {g.pricesSales ? <Chip tone="sky">Sets prices</Chip> : null}
              {g.isActive ? null : <Chip tone="gray">Switched off</Chip>}
            </span>
          ))
        )}
        <Link href="/admin/pricing/groups" className="text-sm font-semibold text-sky-700 underline-offset-2 hover:underline">
          Change in Customer groups
        </Link>
      </div>
    </div>
  );
}
