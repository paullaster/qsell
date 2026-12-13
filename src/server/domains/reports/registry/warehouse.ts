import type { BinReportCode } from '@/lib/bins-report-words';
import type { ReportDefinition } from './definition';
import type { MessageId } from '@/lib/reports/messages';

/**
 * The warehouse reports. Each keeps the Warehouse reports screen, which draws it, narrows it by place and period and
 * downloads it; listing them here makes them found from the Reports page, permissioned and documented like the rest.
 * Each has its own address under Reports, and that address opens the screen on its report.
 */

const GUIDE = '18-bins-and-layout.md';
const TIED = {
  kind: 'subledger',
  control: 'Stock held in bins adds up to the stock the location ledger holds, to the unit (bin-reports.integration.test.ts).',
} as const;
const NOT_TIED = {
  kind: 'none',
  reason: 'A record of work done or changed in the warehouse; it has no counterpart in the ledgers to add up to.',
} as const;

interface Entry {
  code: BinReportCode;
  id: string;
  tied: boolean;
  keywords: readonly string[];
}

const ENTRIES: readonly Entry[] = [
  { code: 'stock_by_bin', id: 'stock_by_bin', tied: true, keywords: ['stock by bin', 'bin contents', 'what is in each bin', 'stock by zone', 'bin stock'] },
  { code: 'expiry_ageing', id: 'expiry_ageing', tied: true, keywords: ['expiry ageing', 'expiring stock', 'near expiry', 'shelf life', 'expired stock'] },
  { code: 'bin_utilisation', id: 'bin_utilisation', tied: true, keywords: ['bin utilisation', 'warehouse space', 'empty bins', 'capacity', 'bin fill'] },
  { code: 'put_away_performance', id: 'put_away_performance', tied: false, keywords: ['put away time', 'put-away performance', 'receiving speed', 'putaway'] },
  { code: 'pick_performance', id: 'pick_performance', tied: false, keywords: ['pick performance', 'picker productivity', 'short picks', 'lines per hour'] },
  { code: 'count_accuracy', id: 'count_accuracy', tied: false, keywords: ['count accuracy', 'stock count differences', 'cycle count', 'counter accuracy'] },
  { code: 'slotting', id: 'slotting', tied: false, keywords: ['slotting', 'bin layout advice', 'fast movers', 'warehouse layout'] },
  { code: 'shrinkage', id: 'shrinkage', tied: false, keywords: ['shrinkage', 'stock write down', 'stock loss', 'damaged stock'] },
  { code: 'lot_trace', id: 'lot_trace', tied: false, keywords: ['batch trace', 'lot trace', 'recall', 'batch number', 'traceability'] },
  { code: 'putaway_overrides', id: 'putaway_overrides', tied: false, keywords: ['put-away overrides', 'bin override', 'different bin', 'putaway exceptions'] },
  { code: 'bin_ledger', id: 'bin_ledger', tied: false, keywords: ['bin ledger', 'bin movements', 'stock movement by bin', 'bin history'] },
  { code: 'unsellable_stock', id: 'unsellable_stock', tied: true, keywords: ['stock on hold', 'unsellable stock', 'quarantine', 'recalled stock', 'held stock'] },
  { code: 'idle_stock', id: 'idle_stock', tied: true, keywords: ['idle stock', 'dead stock', 'slow moving stock', 'stock not moved'] },
  { code: 'job_lists', id: 'job_lists', tied: false, keywords: ['warehouse work', 'job lists', 'open pick lists', 'put away lists', 'picker work'] },
];

/** The hub code of a warehouse report, and back. */
export const warehouseReportCode = (code: BinReportCode): string => `warehouse-${code.replace(/_/g, '-')}`;

export const WAREHOUSE_REPORTS: readonly ReportDefinition[] = ENTRIES.map((e) => ({
  code: warehouseReportCode(e.code),
  titleId: `report.warehouse_${e.code}.title` as MessageId,
  questionId: `report.warehouse_${e.code}.question` as MessageId,
  family: 'inventory',
  permissions: ['stock:read'],
  measures: [],
  dimensions: [],
  tier: 'live',
  scope: 'company',
  tieOut: e.tied ? TIED : NOT_TIED,
  sensitivity: 'normal',
  exportFormats: [],
  maxRows: 5000,
  timeoutMs: 30_000,
  keywords: e.keywords,
  docs: { file: GUIDE, heading: 'Warehouse reports' },
  view: 'legacy',
  href: `/admin/reports/${warehouseReportCode(e.code)}`,
  catalogue: 'pending',
}));
