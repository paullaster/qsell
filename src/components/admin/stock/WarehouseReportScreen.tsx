import { BinReportsClient } from '@/components/admin/stock/BinReportsClient';
import { SettingsFrame } from '@/components/admin/settings/frame';
import type { BinReportCode } from '@/lib/bins-report-words';

/** One warehouse report's own address under Reports: the warehouse reports screen, opened on that report. */
export function WarehouseReportScreen({ report }: { report: BinReportCode }) {
  return (
    <SettingsFrame label="warehouse reports">
      <BinReportsClient initial={report} />
    </SettingsFrame>
  );
}
