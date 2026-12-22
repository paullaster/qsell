'use client';

import { useRouter } from 'next/navigation';
import { use, useId, useState } from 'react';
import { saveAdvanceRulesAction, type advanceRulesAction } from '@/server/domains/finance/advances/advance-actions';
import { APPROVAL_MODES, type ApprovalMode } from '@/lib/advance-payment';
import type { Choice } from '@/lib/payment-options';
import { SegmentedChoice } from '@/components/ui/SegmentedChoice';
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
  const [block, setBlock] = useState(String(r.blockDays));
  const [mode, setMode] = useState<ApprovalMode>(r.approvalMode);
  const [own, setOwn] = useState(r.writerMayApprove);
  const [prepaid, setPrepaid] = useState<Choice | null>(r.prepaidAccountId === null ? null : { id: r.prepaidAccountId, label: r.prepaidAccountLabel ?? '' });
  const [capital, setCapital] = useState<Choice | null>(r.capitalAccountId === null ? null : { id: r.capitalAccountId, label: r.capitalAccountLabel ?? '' });
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const can = view.can.settings;
  return (
    <div className="w-full space-y-4">
      <PageHeader title="Advance payment settings" />
      <form
        className={`${cardClass} space-y-4`}
        aria-label="Advance payment settings"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          const res = await attempt(saveAdvanceRulesAction({ accountId: account?.id ?? '', salaryLimit: salary, expenseLimit: expense, retireDays: days, blockDays: block, approvalMode: mode, writerMayApprove: own, prepaidAccountId: prepaid?.id ?? '', capitalAccountId: capital?.id ?? '' }));
          setBusy(false);
          if (!res.ok) { setNotice({ kind: 'error', text: res.error }); return; }
          setNotice({ kind: 'ok', text: 'Saved.' });
          router.refresh();
        }}
      >
        <div>
          <SegmentedChoice label="How an advance is approved" value={mode} options={APPROVAL_MODES.map((m) => ({ value: m.value, label: m.label }))} onChange={setMode} disabled={!can} />
          <p className="mt-1.5 text-sm text-fg-muted">{APPROVAL_MODES.find((m) => m.value === mode)?.hint} Who approves, and in what order, is set under Approvals, where advances and payment vouchers each have their own workflow.</p>
          <label htmlFor={`${uid}-own`} className="mt-3 flex min-h-10 items-start gap-2 text-sm text-fg-strong">
            <input id={`${uid}-own`} type="checkbox" checked={own} onChange={(e) => setOwn(e.target.checked)} disabled={!can} className="mt-0.5 h-5 w-5" />
            <span>
              The person who wrote an advance may also approve it
              <span className="mt-1 block text-xs text-fg-muted">Only if their role lets them approve advances. Left off, someone else must approve every advance. A business run by one person will want it on.</span>
            </span>
          </label>
        </div>
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          <div className="md:col-span-2">
            {can ? <ChoicePicker label="Staff advances are kept in" source="advance-rule-accounts" choice={account} onChoice={setAccount} placeholder="Search accounts" /> : <Field id={`${uid}-acc`} label="Staff advances are kept in"><p className="text-sm text-fg">{r.accountLabel}</p></Field>}
          </div>
          <Field id={`${uid}-sal`} label="Most for a salary advance" hint="0 for no limit"><input id={`${uid}-sal`} inputMode="decimal" value={salary} onChange={(e) => setSalary(e.target.value)} disabled={!can} className={`${fieldClass} text-right font-mono`} autoComplete="off" /></Field>
          <Field id={`${uid}-exp`} label="Most for an expense advance" hint="0 for no limit"><input id={`${uid}-exp`} inputMode="decimal" value={expense} onChange={(e) => setExpense(e.target.value)} disabled={!can} className={`${fieldClass} text-right font-mono`} autoComplete="off" /></Field>
          <Field id={`${uid}-days`} label="Days to account for an expense advance" hint="Counted from the day it is paid"><input id={`${uid}-days`} inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} disabled={!can} className={`${fieldClass} text-right font-mono`} autoComplete="off" /></Field>
          <div className="md:col-span-2">
            {can ? <ChoicePicker label="A service paid ahead is held in" source="advance-rule-accounts" choice={prepaid} onChoice={setPrepaid} placeholder="Search accounts" /> : <Field id={`${uid}-pre`} label="A service paid ahead is held in"><p className="text-sm text-fg">{r.prepaidAccountLabel}</p></Field>}
          </div>
          <div className="md:col-span-2">
            {can ? <ChoicePicker label="A capital asset paid ahead is held in" source="advance-rule-accounts" choice={capital} onChoice={setCapital} placeholder="Search accounts" /> : <Field id={`${uid}-cap`} label="A capital asset paid ahead is held in"><p className="text-sm text-fg">{r.capitalAccountLabel}</p></Field>}
          </div>
          <Field id={`${uid}-block`} label="Refuse a new advance after" hint="Days an earlier one may stay uncleared; 0 for never"><input id={`${uid}-block`} inputMode="numeric" value={block} onChange={(e) => setBlock(e.target.value)} disabled={!can} className={`${fieldClass} text-right font-mono`} autoComplete="off" /></Field>
        </div>
        <Message notice={notice} />
        {can ? <div><button type="submit" className={primaryClass} disabled={busy}>Save the settings</button></div> : null}
      </form>
    </div>
  );
}
