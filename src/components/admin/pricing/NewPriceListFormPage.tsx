'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { createPriceListAction, type PricingLookups } from '@/server/domains/pricing/actions';
import { PageHeader } from '../approvals/shared';
import { PriceListForm } from './PriceListForm';

/** A new price list, on a page of its own: saved as a draft, then opened to add prices and put in force. */
export function NewPriceListFormPage({ lookups }: { lookups: PricingLookups }) {
  const router = useRouter();
  return (
    <div className="w-full space-y-5">
      <p className="text-xs">
        <Link href="/admin/pricing" className="inline-flex min-h-10 items-center text-indigo-700 hover:underline focus-visible:outline-2 focus-visible:outline-indigo-500">
          ← All price lists
        </Link>
      </p>
      <PageHeader title="New price list">Choose who it is for and what currency it is in. You add the prices on the next screen.</PageHeader>
      <PriceListForm
        mode="create"
        lookups={lookups}
        names={{}}
        submitLabel="Create as draft"
        onCancel={() => router.push('/admin/pricing')}
        onSubmit={async (values, reason) => {
          const r = await createPriceListAction(values, reason);
          if (r.ok) router.push(`/admin/pricing/lists/${r.data.id}`);
          return r.ok ? { ok: true } : { ok: false, error: r.error, issues: r.issues };
        }}
      />
    </div>
  );
}
