'use client';

import { useEffect, useState } from 'react';
import { documentStandingAction, recallDocumentAction } from '@/server/domains/controls/recall-actions';
import { ApproverStanding, type Standing } from '@/components/ui/ApproverStanding';

interface Loaded {
  standing: Standing;
  canRecall: boolean;
}

/**
 * Who a document that is waiting for approval is waiting for, and the sender's Recall button. It asks the server about the document itself, so a screen
 * only says which document it shows; it is drawn only for a document that is waiting, and is empty for anyone who is neither waiting nor the sender.
 */
export function RecallPanel({ kind, documentId, refreshKey = 0 }: { kind: 'payment_run' | 'supplier_invoice' | 'sales_order' | 'sales_quote' | 'refund' | 'credit_adjustment' | 'purchase_order' | 'vendor_payment' | 'petty_cash_voucher' | 'vendor_advance' | 'po_amendment' | 'stock_transfer' | 'stock_count'; documentId: string; refreshKey?: number }) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  useEffect(() => {
    let live = true;
    // Where the answer cannot be had the panel stays out of the way: the screen has everything it needs without it.
    void documentStandingAction(kind, documentId)
      .then((res) => {
        if (live && res.ok) setLoaded(res.data);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [kind, documentId, refreshKey]);
  if (loaded === null) return null;
  return <ApproverStanding standing={loaded.standing} canRecall={loaded.canRecall} recall={() => recallDocumentAction(kind, documentId)} />;
}
