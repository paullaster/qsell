'use client';

import { useEffect, useState } from 'react';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import {
  Message,
  buttonClass,
  cardClass,
  type Notice,
  attempt,
} from '@/components/admin/finance/ui';
import { RETURN_CREDIT_CHOICES, type ReturnCreditTiming } from '@/lib/returns/return-credit';
import type { Choice } from '@/lib/payment-options';
import {
  returnCreditRuleAction,
  setReturnCreditRuleAction,
} from '@/server/domains/finance/receivables/actions';

const choiceOf = (mode: ReturnCreditTiming): Choice => ({
  id: mode,
  label: RETURN_CREDIT_CHOICES.find((c) => c.id === mode)?.label ?? mode,
});

/** The company's rule for when a customer's return is credited. Only people allowed to change finance settings can save it. */
export function ReturnCreditRuleCard() {
  const [saved, setSaved] = useState<ReturnCreditTiming | null>(null);
  const [choice, setChoice] = useState<Choice | null>(null);
  const [canEdit, setCanEdit] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);

  useEffect(() => {
    let live = true;
    void attempt(returnCreditRuleAction()).then((res) => {
      if (!live || !res.ok) return;
      setSaved(res.data.mode);
      setChoice(choiceOf(res.data.mode));
      setCanEdit(res.data.canEdit);
    });
    return () => {
      live = false;
    };
  }, []);

  if (saved === null || choice === null) return null;

  const save = async () => {
    setBusy(true);
    setNotice(null);
    const res = await attempt(setReturnCreditRuleAction(choice.id));
    setBusy(false);
    if (!res.ok) {
      setNotice({ kind: 'error', text: res.error });
      return;
    }
    setSaved(res.data.mode);
    setNotice({ kind: 'ok', text: 'Saved. It applies to returns accepted from now on.' });
  };

  return (
    <section className={`${cardClass} space-y-3`} aria-label="When a return is credited">
      <div>
        <h2 className="text-sm font-bold text-fg-strong">When a return is credited</h2>
        <p className="mt-1 text-xs text-fg-muted">
          Crediting once the goods are counted back in is safest: the credit note is for what
          actually arrived, and nothing is credited for goods that never come. Crediting as the
          return is accepted gives the customer the credit at once, with the goods expected back.
        </p>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <ChoicePicker
          label="A return is credited"
          source="return-credit-timings"
          choice={choice}
          onChoice={(c) => c !== null && setChoice(c)}
          clearable={false}
          disabled={!canEdit}
        />
        {canEdit ? (
          <div className="flex items-end">
            <button
              type="button"
              className={buttonClass}
              onClick={() => void save()}
              disabled={busy || choice.id === saved}
            >
              Save rule
            </button>
          </div>
        ) : null}
      </div>
      <Message notice={notice} />
    </section>
  );
}
