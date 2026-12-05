'use client';

import { use, useState } from 'react';
import type { ItemPostingView } from '@/lib/item-posting';
import { setItemPostingGroupAction } from '@/server/domains/item-card/actions';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { InlineConfirm } from '@/components/ui/InlineConfirm';
import { attempt, LoadFailed, Message, type Notice } from '@/components/ui/screen-kit';
import type { Choice } from '@/lib/payment-options';
import type { Answer } from './boxes';

/**
 * The finance posting group of the item. Its sales, returns, stock and cost of sales post to the accounts of this group; with none the
 * company's default group is used. Changing it changes what reaches the ledger, so only people who may edit posting setup see the picker.
 */
export function PostingBox({ productId, answer, canEdit }: { productId: string; answer: Answer<ItemPostingView>; canEdit: boolean }) {
  const first = use(answer);
  const [view, setView] = useState<ItemPostingView | null>(first.ok ? first.data : null);
  const [notice, setNotice] = useState<Notice>(null);
  const [busy, setBusy] = useState(false);
  if (!first.ok || view === null) return <LoadFailed error={first.ok ? 'Could not load.' : first.error} />;

  const change = async (groupId: string | null) => {
    setBusy(true);
    const res = await attempt(setItemPostingGroupAction(productId, groupId));
    setBusy(false);
    if (res.ok) {
      setView(res.data);
      setNotice({ kind: 'ok', text: 'Saved.' });
    } else {
      setNotice({ kind: 'error', text: res.error });
    }
  };
  const chosen: Choice | null = view.group === null ? null : { id: view.group.id, label: view.group.name };

  return (
    <div className="space-y-3" data-posting>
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
      {view.lockedBecause === null ? null : <p className="text-xs text-fg-muted">{view.lockedBecause}</p>}
      {view.stockValueCents === 0 ? null : (
        <p className="text-xs text-fg-muted">Changing the group moves this item&rsquo;s stock, worth {(view.stockValueCents / 100).toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} at cost, from one stock account to the other.</p>
      )}
      {canEdit ? (
        <div className="max-w-sm space-y-2">
          <ChoicePicker
            label="Posting group"
            source="product-posting-groups"
            choice={chosen}
            onChoice={(c) => {
              if (c !== null && c.id !== view.group?.id) void change(c.id);
            }}
            placeholder="Choose a group"
            disabled={busy || view.lockedBecause !== null}
            clearable={false}
          />
          {view.group === null ? null : (
            <InlineConfirm label="Use the default posting group" action="Use the default group" confirm="Yes, use it" busy={busy} onConfirm={() => void change(null)} />
          )}
        </div>
      ) : null}
      <Message notice={notice} />
    </div>
  );
}
