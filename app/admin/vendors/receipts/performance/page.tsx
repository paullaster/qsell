import type { Metadata } from 'next';
import { Suspense } from 'react';
import { vendorPerformanceAction } from '@/server/domains/vendors/rgn-actions';
import { VendorPerformanceClient } from '@/components/admin/vendors/VendorPerformanceClient';
import { PageSkeleton } from '@/components/ui/screen-kit';
import { businessDate } from '@/server/kernel/numbering/business-date';

export const metadata: Metadata = { title: 'How vendors delivered' };

export default function VendorPerformancePage() {
  const to = businessDate(new Date());
  const from = businessDate(new Date(Date.parse(`${to}T00:00:00Z`) - 89 * 86400000));
  return (
    <Suspense fallback={<PageSkeleton label="the vendors" />}>
      <VendorPerformanceClient initial={vendorPerformanceAction({ from, to })} from={from} to={to} />
    </Suspense>
  );
}
