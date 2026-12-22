import { NewAccountClient } from '@/components/admin/finance/NewAccountClient';
import { FinancePage } from '@/components/admin/finance/gate';

export default function Page() {
  return (
    <FinancePage label="a new account">
      <NewAccountClient variant="page" />
    </FinancePage>
  );
}
