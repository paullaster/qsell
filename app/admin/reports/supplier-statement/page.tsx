import { Suspense } from 'react';
import { SupplierStatementPage } from '@/components/admin/vendors/SupplierStatementPage';
import { SupplierPicker } from '@/components/admin/vendors/SupplierPicker';
import { startStatement } from '@/server/domains/vendors/statement-page';
import { PageSkeleton } from '@/components/ui/screen-kit';
import { MissingAs404 } from '@/components/ui/missing-record';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The Reports entry for the supplier statement: choose the supplier, and the statement opens below. */
export default function Page({ searchParams }: { searchParams: Promise<{ vendor?: string | string[] }> }) {
  const chosen = searchParams.then((q) => (typeof q.vendor === 'string' && UUID.test(q.vendor) ? q.vendor : null));
  return (
    <Suspense fallback={<PageSkeleton label="the statement" />}>
      <Chosen chosen={chosen} />
    </Suspense>
  );
}

async function Chosen({ chosen }: { chosen: Promise<string | null> }) {
  const id = await chosen;
  if (id === null) return <SupplierPicker vendorId={null} />;
  const idOf = Promise.resolve(id);
  const { today, first } = startStatement(idOf);
  return (
    <div className="w-full space-y-5">
      <SupplierPicker vendorId={id} />
      <MissingAs404 result={first}>
        <SupplierStatementPage key={id} idPromise={idOf} today={today} initialPromise={first} />
      </MissingAs404>
    </div>
  );
}
