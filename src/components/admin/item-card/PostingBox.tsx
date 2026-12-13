'use client';

import { use } from 'react';
import type { ItemPostingView } from '@/lib/item-posting';
import { LoadFailed } from '@/components/ui/screen-kit';
import { PostingGroupField } from '@/components/admin/finance/PostingGroupField';
import type { Answer } from './boxes';

/**
 * The finance posting group of the item. Its sales, returns, stock and cost of sales post to the accounts of this group; with none the
 * company's default group is used. Changing it changes what reaches the ledger, so the change is made as a dated one, by someone allowed to assign posting groups.
 */
export function PostingBox({ productId, answer, canEdit }: { productId: string; answer: Answer<ItemPostingView>; canEdit: boolean }) {
  const first = use(answer);
  const view = first.ok ? first.data : null;
  if (!first.ok || view === null) return <LoadFailed error={first.ok ? 'Could not load.' : first.error} />;

  return (
    <div className="space-y-3" data-posting>
      {view.lockedBecause === null ? null : <p className="text-xs text-fg-muted">{view.lockedBecause}</p>}
      {view.stockValueCents === 0 ? null : (
        <p className="text-xs text-fg-muted">Changing the group moves this item&rsquo;s stock, worth {(view.stockValueCents / 100).toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} at cost, from one stock account to the other.</p>
      )}
      {canEdit ? null : (
        <p className="text-sm text-fg">
          {view.group === null ? (
            <>
              Posts under the company&rsquo;s default group, <span className="font-mono font-semibold">{view.defaultCode}</span>.
            </>
          ) : (
            <>
              Posts under <span className="font-semibold">{view.group.name}</span> <span className="font-mono text-fg-muted">({view.group.code})</span>.
            </>
          )}
        </p>
      )}
      {canEdit ? <PostingGroupField kind="item" entityId={productId} /> : null}
    </div>
  );
}
