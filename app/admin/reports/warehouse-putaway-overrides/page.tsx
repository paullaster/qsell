import type { Metadata } from 'next';
import { WarehouseReportScreen } from '@/components/admin/stock/WarehouseReportScreen';

export const metadata: Metadata = { title: 'Put-away overrides' };

export default function Page() {
  return <WarehouseReportScreen report="putaway_overrides" />;
}
