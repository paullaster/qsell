import { businessDate } from '@/server/kernel/numbering/business-date';
import { statementPeriods } from '@/lib/vendor-statement';
import { supplierStatementAction } from './payment-actions';

/** What a statement page needs to start: today (the business's own date) and the first answer, for this year to date. */
export function startStatement(vendorId: Promise<string>): { today: string; first: ReturnType<typeof supplierStatementAction> } {
  const today = businessDate();
  const year = statementPeriods(today).find((p) => p.id === 'year');
  return { today, first: vendorId.then((id) => supplierStatementAction(id, { from: year?.from, to: year?.to })) };
}
