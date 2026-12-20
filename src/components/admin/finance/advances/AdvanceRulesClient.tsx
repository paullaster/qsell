'use client';

import { useRouter } from 'next/navigation';
import { use, useId, useState } from 'react';
import { saveAdvanceRulesAction, type advanceRulesAction } from '@/server/domains/finance/advances/advance-actions';
import type { Choice } from '@/lib/payment-options';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { Field, LoadFailed, Message, PageHeader, attempt, cardClass, fieldClass, primaryClass, type Notice } from '@/components/ui/screen-kit';

type Answer = Awaited<ReturnType<typeof advanceRulesAction>>;
type View = Extract<Answer, { ok: true }>['data'];

export function AdvanceRulesClient({ viewPromise }: { viewPromise: Promise<Answer> }) {
  const res = use(viewPromise);
  return res.ok ? <Rules view={res.data} /> : <LoadFailed error={res.error} />;
}

function Rules({ view }: { view: View }) {
  const uid = useId();
  const router = useRouter();
  const r = view.rules;
  const [account, setAccount] = useState<Choice | null>(r.accountId === null ? null : { id: r.accountId, label: r.accountLabel ?? '' });
  const [salary, setSalary] = useState(r.salaryLimit);
  const [expense, setExpense] = useState(r.expenseLimit);
  const [days, setDays] = useState(String(r.retireDays));
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const can = view.can.settings;
  return (
    <div className="w-full space-y-4">
      <PageHeader title="Advance rules" />
      <form
        className={`${cardClass} space-y-4`}
        aria-label="Advance rules"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          const res = await attempt(saveAdvanceRulesAction({ accountId: account?.id ?? '', salaryLimit: salary, expenseLimit: expense, retireDays: days }));
          setBusy(false);
          if (!res.ok) { setNotice({ kind: 'error', text: res.error }); return; }
          setNotice({ kind: 'ok', text: 'Saved.' });
          router.refresh();
        }}
      >
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          <div className="md:col-span-2">
            {can ? <ChoicePicker label="Staff advances are kept in" source="advance-rule-accounts" choice={account} onChoice={setAccount} placeholder="Search accounts" /> : <Field id={`${uid}-acc`} label="Staff advances are kept in"><p className="text-sm text-fg">{r.accountLabel}</p></Field>}
          </div>
          <Field id={`${uid}-sal`} label="Most for a salary advance" hint="0 for no limit"><input id={`${uid}-sal`} inputMode="decimal" value={salary} onChange={(e) => setSalary(e.target.value)} disabled={!can} className={`${fieldClass} text-right font-mono`} autoComplete="off" /></Field>
          <Field id={`${uid}-exp`} label="Most for an expense advance" hint="0 for no limit"><input id={`${uid}-exp`} inputMode="decimal" value={expense} onChange={(e) => setExpense(e.target.value)} disabled={!can} className={`${fieldClass} text-right font-mono`} autoComplete="off" /></Field>
          <Field id={`${uid}-days`} label="Days to account for an expense advance" hint="Counted from the day it is paid"><input id={`${uid}-days`} inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} disabled={!can} className={`${fieldClass} text-right font-mono`} autoComplete="off" /></Field>
        </div>
        <Message notice={notice} />
        {can ? <div><button type="submit" className={primaryClass} disabled={busy}>Save the rules</button></div> : null}
      </form>
    </div>
  );
}
