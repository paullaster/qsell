import type { Metadata } from 'next';
import { WarehouseReportScreen } from '@/components/admin/stock/WarehouseReportScreen';

export const metadata: Metadata = { title: 'Put-away performance' };

export default function Page() {
  return <WarehouseReportScreen report="put_away_performance" />;
}
