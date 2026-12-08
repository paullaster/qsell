'use client';

import { useEffect, useState } from 'react';
import { assignPostingGroupAction, mayAssignPostingGroupsAction } from '@/server/domains/finance/posting-group-actions';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { POSTING_GROUP_WORDS, type PostingGroupKindName } from '@/lib/posting-groups';
import type { Choice } from '@/lib/payment-options';
import { attempt, today } from './ui';

const SOURCE: Record<PostingGroupKindName, string> = { customer: 'pg-customer-groups', vendor: 'pg-vendor-groups', item: 'pg-item-groups', staff: 'pg-staff-groups', bank_account: 'pg-bank-groups', payment_method: 'pg-bank-groups' };

/** The posting group on a form that makes someone new. Blank means the kind's default group. Shown only to people who may assign groups. */
export function PostingGroupChoice({ kind, choice, onChoice }: { kind: PostingGroupKindName; choice: Choice | null; onChoice: (c: Choice | null) => void }) {
  const [allowed, setAllowed] = useState(false);
  useEffect(() => {
    let live = true;
    void mayAssignPostingGroupsAction().then((ok) => {
      if (live) setAllowed(ok);
    });
    return () => {
      live = false;
    };
  }, []);
  if (!allowed) return null;
  return <ChoicePicker label={POSTING_GROUP_WORDS[kind].groupOf} source={SOURCE[kind]} choice={choice} onChoice={onChoice} placeholder="The default group" />;
}

/** Puts the new record in the chosen group from today; null when nothing was chosen or it worked, the reason when it did not. */
export async function placeNewInGroup(kind: PostingGroupKindName, entityId: string, choice: Choice | null): Promise<string | null> {
  if (choice === null) return null;
  const res = await attempt(assignPostingGroupAction({ kind, entityId, groupKey: choice.id, effectiveFrom: today() }));
  return res.ok ? null : res.error;
}

/** The id a create action gave back, when it gave one. */
export function createdId(data: unknown): string | null {
  return typeof data === 'object' && data !== null && 'id' in data && typeof data.id === 'string' ? data.id : null;
}
