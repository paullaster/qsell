import type { Metadata } from 'next';
import { WarehouseReportScreen } from '@/components/admin/stock/WarehouseReportScreen';

export const metadata: Metadata = { title: 'Count accuracy' };

export default function Page() {
  return <WarehouseReportScreen report="count_accuracy" />;
}
