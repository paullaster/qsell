import type { Metadata } from 'next';
import { WarehouseReportScreen } from '@/components/admin/stock/WarehouseReportScreen';

export const metadata: Metadata = { title: 'Stock by bin' };

export default function Page() {
  return <WarehouseReportScreen report="stock_by_bin" />;
}
