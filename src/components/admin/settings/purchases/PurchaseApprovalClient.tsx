'use client';

import { use, useId, useState } from 'react';
import { savePurchaseApprovalRulesAction, type purchaseApprovalRulesAction } from '@/server/domains/vendors/po-actions';
import { ControlsClient } from '@/components/admin/settings/ControlsClient';
import type { controlsAction } from '@/server/domains/controls/actions';
import { LoadFailed, Message, PageHeader, attempt, cardClass, primaryClass, type Notice } from '@/components/ui/screen-kit';

type Loaded = Awaited<ReturnType<typeof purchaseApprovalRulesAction>>;

export function PurchaseApprovalClient({ firstPromise, controls }: { firstPromise: ReturnType<typeof purchaseApprovalRulesAction>; controls: ReturnType<typeof controlsAction> }) {
  const res: Loaded = use(firstPromise);
  return res.ok ? <Body initial={res.data.writerMayApproveOrders} controls={controls} /> : <LoadFailed error={res.error} />;
}

function Body({ initial, controls }: { initial: boolean; controls: ReturnType<typeof controlsAction> }) {
  const uid = useId();
  const [on, setOn] = useState(initial);
  const [saved, setSaved] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const save = async () => {
    setBusy(true);
    setNotice(null);
    const r = await attempt(savePurchaseApprovalRulesAction({ writerMayApproveOrders: on }));
    setBusy(false);
    if (r.ok) {
      setSaved(on);
      setNotice({ kind: 'ok', text: 'Saved.' });
    } else setNotice({ kind: 'error', text: r.error });
  };
  return (
    <div className="w-full space-y-5">
      <PageHeader title="Purchase approval" intro="Who may approve a purchase order." />
      <Message notice={notice} />
      <form className={`${cardClass} space-y-3`} aria-label="Purchase approval" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <label htmlFor={`${uid}-w`} className="flex min-h-10 items-start gap-2 text-sm text-fg-strong">
          <input id={`${uid}-w`} type="checkbox" checked={on} onChange={(e) => setOn(e.target.checked)} className="mt-0.5 h-5 w-5" />
          <span>
            The person who wrote an order may also approve it
            <span className="mt-1 block text-xs text-fg-muted">Only if their role lets them approve purchase orders. Left off, someone else must approve every order, and the writer can only take it back to draft. A smaller business with one buyer may want it on.</span>
          </span>
        </label>
        <button type="submit" className={primaryClass} disabled={busy || on === saved}>{busy ? 'Saving…' : 'Save'}</button>
      </form>
      <ControlsClient promise={controls} title="Other documents: who may do both steps" />
    </div>
  );
}
