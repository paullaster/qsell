'use client';

import Link from 'next/link';
import { use } from 'react';
import type { supplierStatementAction } from '@/server/domains/vendors/payment-actions';
import { LoadFailed, PageHeader, buttonClass } from '@/components/ui/screen-kit';
import { SupplierStatement } from './SupplierStatement';

/** A supplier's statement on a page of its own, for the payables screens and for the Reports menu. */
export function SupplierStatementPage({ idPromise, today, initialPromise }: { idPromise: Promise<string>; today: string; initialPromise: ReturnType<typeof supplierStatementAction> }) {
  const id = use(idPromise);
  const res = use(initialPromise);
  if (!res.ok) return <LoadFailed error={res.error} />;
  const s = res.data.statement;
  return (
    <div className="w-full space-y-5">
      <PageHeader
        title={`Statement: ${s.vendorName}`}
        intro={s.vendorNumber === '' ? undefined : `Supplier ${s.vendorNumber}`}
        actions={<Link href={`/admin/vendors/${id}`} className={buttonClass}>Vendor card</Link>}
      />
      <SupplierStatement vendorId={id} today={today} initialPromise={initialPromise} />
    </div>
  );
}
