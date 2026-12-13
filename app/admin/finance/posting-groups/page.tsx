import { postingGroupsOverviewAction } from '@/server/domains/finance/posting-group-actions';
import { PostingGroupsClient } from '@/components/admin/finance/PostingGroupsClient';
import { FinancePage } from '@/components/admin/finance/gate';

export default function Page() {
  const view = postingGroupsOverviewAction('customer');
  return (
    <FinancePage label="posting groups">
      <PostingGroupsClient viewPromise={view} />
    </FinancePage>
  );
}
