'use client';

import { use, useId, useState } from 'react';
import { savePaymentApprovalAction, type paymentRulesAction } from '@/server/domains/vendors/payment-terms-actions';
import { ControlsClient } from '@/components/admin/settings/ControlsClient';
import type { controlsAction } from '@/server/domains/controls/actions';
import { Field, LoadFailed, Message, PageHeader, attempt, cardClass, fieldClass, primaryClass, type Notice } from '@/components/ui/screen-kit';

type Rules = Extract<Awaited<ReturnType<typeof paymentRulesAction>>, { ok: true }>['data'];

export function PaymentRulesClient({ initialPromise, controls }: { initialPromise: ReturnType<typeof paymentRulesAction>; controls: ReturnType<typeof controlsAction> }) {
  const res = use(initialPromise);
  return res.ok ? <Rules rules={res.data} controls={controls} /> : <LoadFailed error={res.error} />;
}

function Rules({ rules, controls }: { rules: Rules; controls: ReturnType<typeof controlsAction> }) {
  return (
    <div className="w-full space-y-5">
      <PageHeader title="Payment voucher" intro="Who approves and pays a voucher, and how payment runs behave." />
      <ApprovalPanel initial={{ approve: rules.accounts.writerMayApprove, pay: rules.accounts.writerMayPay, above: rules.accounts.threeAbove }} />
      <ControlsClient promise={controls} title="Payment runs" />
    </div>
  );
}

function ApprovalPanel({ initial }: { initial: { approve: boolean; pay: boolean; above: string } }) {
  const uid = useId();
  const [approve, setApprove] = useState(initial.approve);
  const [pay, setPay] = useState(initial.pay);
  const [above, setAbove] = useState(initial.above);
  const [saved, setSaved] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const unchanged = approve === saved.approve && pay === saved.pay && above === saved.above;
  const save = async () => {
    setBusy(true);
    setNotice(null);
    const res = await attempt(savePaymentApprovalAction({ writerMayApprove: approve, writerMayPay: pay, threeAbove: above }));
    setBusy(false);
    if (res.ok) {
      setSaved({ approve, pay, above });
      setNotice({ kind: 'ok', text: 'Saved.' });
    } else setNotice({ kind: 'error', text: res.error });
  };
  return (
    <form className={`${cardClass} space-y-4`} aria-label="Payment approval" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <h2 className="text-sm font-bold text-fg-strong">Who approves and who pays</h2>
      <Message notice={notice} />
      <label htmlFor={`${uid}-a`} className="flex min-h-10 items-start gap-2 text-sm text-fg-strong">
        <input id={`${uid}-a`} type="checkbox" checked={approve} onChange={(e) => setApprove(e.target.checked)} className="mt-0.5 h-5 w-5" />
        <span>
          The person who prepared a payment voucher may also approve it
          <span className="mt-1 block text-xs text-fg-muted">Only if their role lets them approve payments. Left off, someone else must approve every voucher. An approval workflow, where one is set up, decides first.</span>
        </span>
      </label>
      <div className="grid gap-4 md:grid-cols-2">
        <Field id={`${uid}-t`} label="A payment of at least this value needs a third person to pay it" hint="Set by the company: there is no built-in figure. 0 means no payment needs a third person. Where an approval workflow for released payments is set up, it decides instead.">
          <input id={`${uid}-t`} inputMode="decimal" value={above} onChange={(e) => setAbove(e.target.value)} className={`${fieldClass} font-mono`} autoComplete="off" />
        </Field>
      </div>
      <label htmlFor={`${uid}-p`} className="flex min-h-10 items-start gap-2 text-sm text-fg-strong">
        <input id={`${uid}-p`} type="checkbox" checked={pay} onChange={(e) => setPay(e.target.checked)} className="mt-0.5 h-5 w-5" />
        <span>
          The person who prepared or approved a voucher may also pay it, whatever its value
          <span className="mt-1 block text-xs text-fg-muted">Switches the third-person rule off, including the hold on payments the checks flag. A business run by one person will want it on.</span>
        </span>
      </label>
      <button type="submit" className={primaryClass} disabled={busy || unchanged}>{busy ? 'Saving…' : 'Save'}</button>
    </form>
  );
}
