import { Suspense } from 'react';
import { paymentAccountsAction } from '@/server/domains/vendors/payment-terms-actions';
import { PaymentAccountsClient } from '@/components/admin/vendors/PaymentAccountsClient';
import { PageSkeleton } from '@/components/ui/screen-kit';

export default function Page() {
  const initial = paymentAccountsAction();
  return (
    <Suspense fallback={<PageSkeleton label="vendor payment accounts" />}>
      <PaymentAccountsClient initialPromise={initial} />
    </Suspense>
  );
}
