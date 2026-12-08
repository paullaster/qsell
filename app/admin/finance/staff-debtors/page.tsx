import { staffDebtorsOverviewAction } from '@/server/domains/finance/staff-debtor-actions';
import { StaffDebtorsClient } from '@/components/admin/finance/StaffDebtorsClient';
import { FinancePage } from '@/components/admin/finance/gate';

export default function Page() {
  const view = staffDebtorsOverviewAction();
  return (
    <FinancePage label="staff debtors">
      <StaffDebtorsClient viewPromise={view} />
    </FinancePage>
  );
}
