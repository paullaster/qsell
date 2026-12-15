import { Suspense } from 'react';
import { SupplierStatementPage } from '@/components/admin/vendors/SupplierStatementPage';
import { startStatement } from '@/server/domains/vendors/statement-page';
import { PageSkeleton } from '@/components/ui/screen-kit';
import { MissingAs404 } from '@/components/ui/missing-record';

export default function Page({ params }: { params: Promise<{ vendorId: string }> }) {
  const idOf = params.then(({ vendorId }) => vendorId);
  const { today, first } = startStatement(idOf);
  return (
    <Suspense fallback={<PageSkeleton label="the statement" />}>
      <MissingAs404 result={first}>
        <SupplierStatementPage idPromise={idOf} today={today} initialPromise={first} />
      </MissingAs404>
    </Suspense>
  );
}
