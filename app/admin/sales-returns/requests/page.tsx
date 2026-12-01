import type { Metadata } from 'next';
import { ReturnRequestsClient } from '@/components/admin/sales-returns/ReturnRequestsClient';
import { returnRequestsAction } from '@/server/domains/returns/return-request-actions';

export const metadata: Metadata = { title: 'Return requests' };

export default function ReturnRequestsPage() {
  // The list loads while the screen is drawn; the screen reads it with use() inside Suspense.
  return <ReturnRequestsClient firstPromise={returnRequestsAction('all')} />;
}
