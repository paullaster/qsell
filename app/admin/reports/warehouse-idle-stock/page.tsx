import type { Metadata } from 'next';
import { WarehouseReportScreen } from '@/components/admin/stock/WarehouseReportScreen';

export const metadata: Metadata = { title: 'Stock that has not moved' };

export default function Page() {
  return <WarehouseReportScreen report="idle_stock" />;
}
