import type { Metadata } from 'next';
import { NoOrderReceiptClient } from '@/components/admin/vendors/NoOrderReceiptClient';
import { businessDate } from '@/server/kernel/numbering/business-date';

export const metadata: Metadata = { title: 'Goods with no order' };

export default function NoOrderReceiptPage() {
  return <NoOrderReceiptClient today={businessDate()} />;
}
