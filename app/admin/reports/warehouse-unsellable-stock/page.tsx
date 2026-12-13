import type { Metadata } from 'next';
import { WarehouseReportScreen } from '@/components/admin/stock/WarehouseReportScreen';

export const metadata: Metadata = { title: 'Stock that cannot be sold' };

export default function Page() {
  return <WarehouseReportScreen report="unsellable_stock" />;
}
