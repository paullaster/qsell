import type { Metadata } from 'next';
import { WarehouseReportScreen } from '@/components/admin/stock/WarehouseReportScreen';

export const metadata: Metadata = { title: 'Pick performance' };

export default function Page() {
  return <WarehouseReportScreen report="pick_performance" />;
}
