import type { Metadata } from 'next';
import { Suspense } from 'react';
import { containersAction, stampRegisterAction } from '@/server/domains/vendors/rgn-actions';
import { ReceivingRegistersClient } from '@/components/admin/vendors/ReceivingRegistersClient';
import { PageSkeleton } from '@/components/ui/screen-kit';

export const metadata: Metadata = { title: 'Stamps and containers' };

export default function ReceivingRegistersPage() {
  return (
    <Suspense fallback={<PageSkeleton label="the registers" />}>
      <ReceivingRegistersClient stamps={stampRegisterAction({})} containers={containersAction()} />
    </Suspense>
  );
}
