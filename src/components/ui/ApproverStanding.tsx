'use client';

import { LiveRegion } from '@/components/feedback/LiveRegion';
import Link from 'next/link';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Message, attempt, buttonClass, type Notice } from '@/components/ui/screen-kit';

/** Where a document sent for approval stands, for its own screen (what `stepStanding` answers). */
export interface Standing {
  state: 'fixed' | 'waiting' | 'approved';
  waitingOn: string[];
  decidesInInbox: boolean;
}

/**
 * Who a document is waiting for, in their names, and one button for the person who sent it: recall it to a draft, for as long as no approver has approved it.
 * A person who is one of the approvers is pointed to their Approvals inbox, where the decision is made, instead of being given a button that cannot decide.
 */
export function ApproverStanding({ standing, canRecall, recall, recalledWords = 'Recalled. It is a draft again.' }: { standing: Standing; canRecall: boolean; recall: () => Promise<{ ok: true } | { ok: false; error: string }>; recalledWords?: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const waiting = standing.state === 'waiting';
  if (!waiting && !canRecall) return null;
  const go = async () => {
    setBusy(true);
    setNotice(null);
    const res = await attempt(recall());
    setBusy(false);
    if (!res.ok) {
      setNotice({ kind: 'error', text: res.error });
      return;
    }
    setNotice({ kind: 'ok', text: recalledWords });
    router.refresh();
  };
  return (
    <div className="space-y-2">
      {waiting ? (
        <LiveRegion as="p" kind="status" className="text-sm text-fg">
          {standing.waitingOn.length === 0 ? 'Waiting for the approvers.' : `Waiting for ${standing.waitingOn.join(', ')}.`}
          {standing.decidesInInbox ? <> <Link href="/admin/approvals" className="font-semibold underline">Decide it in your Approvals inbox</Link>.</> : null}
        </LiveRegion>
      ) : null}
      <Message notice={notice} />
      {canRecall ? <button type="button" className={buttonClass} disabled={busy} onClick={() => void go()}>{busy ? 'Recalling…' : 'Recall'}</button> : null}
    </div>
  );
}
