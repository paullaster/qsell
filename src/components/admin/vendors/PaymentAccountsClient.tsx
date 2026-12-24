'use client';

import { use, useId, useState } from 'react';
import { savePaymentAccountsAction, type paymentAccountsAction } from '@/server/domains/vendors/payment-terms-actions';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import type { Choice } from '@/lib/payment-options';
import { Field, LoadFailed, Message, PageHeader, attempt, cardClass, fieldClass, primaryClass, type Notice } from '@/components/ui/screen-kit';

type Accounts = Extract<Awaited<ReturnType<typeof paymentAccountsAction>>, { ok: true }>['data'];

export function PaymentAccountsClient({ initialPromise }: { initialPromise: ReturnType<typeof paymentAccountsAction> }) {
  const res = use(initialPromise);
  return res.ok ? (
    <div className="w-full space-y-5">
      <PageHeader title="Vendor payment accounts" intro="The accounts every payment to a vendor is booked to." />
      <AccountsPanel accounts={res.data} />
    </div>
  ) : <LoadFailed error={res.error} />;
}

function AccountsPanel({ accounts }: { accounts: Accounts }) {
  const uid = useId();
  const [payables, setPayables] = useState<Choice | null>(accounts.payables);
  const [prepayments, setPrepayments] = useState<Choice | null>(accounts.prepayments);
  const [discount, setDiscount] = useState<Choice | null>(accounts.paymentDiscount);
  const [tolerance, setTolerance] = useState<Choice | null>(accounts.paymentTolerance);
  const [withholding, setWithholding] = useState<Choice | null>(accounts.withholdingPayable);
  const [amount, setAmount] = useState(accounts.toleranceAmount);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const save = async () => {
    setBusy(true);
    setNotice(null);
    const res = await attempt(savePaymentAccountsAction({ payables: payables?.id ?? '', prepayments: prepayments?.id ?? '', paymentDiscount: discount?.id ?? '', paymentTolerance: tolerance?.id ?? '', withholdingPayable: withholding?.id ?? '', toleranceAmount: amount }));
    setBusy(false);
    setNotice(res.ok ? { kind: 'ok', text: 'Saved.' } : { kind: 'error', text: res.error });
  };
  return (
    <form className={`${cardClass} space-y-3`} aria-label="Payment accounts" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <p className="text-xs text-fg-muted">These are the accounts of the vendor group “{accounts.groupName}”, which every vendor uses.</p>
      <Message notice={notice} />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <ChoicePicker label="What we owe vendors (payables)" source="payment-gl-accounts" choice={payables} onChoice={setPayables} placeholder="Search by number or name" />
        <ChoicePicker label="Advances paid (prepayments)" source="payment-gl-accounts" choice={prepayments} onChoice={setPrepayments} placeholder="Search by number or name" />
        <ChoicePicker label="Tax withheld (payable to the tax authority)" source="payment-gl-accounts" choice={withholding} onChoice={setWithholding} placeholder="Search by number or name" />
        <ChoicePicker label="Early-payment discounts received" source="payment-gl-accounts" choice={discount} onChoice={setDiscount} placeholder="Search by number or name" />
        <ChoicePicker label="Leftovers closed as tolerance" source="payment-gl-accounts" choice={tolerance} onChoice={setTolerance} placeholder="Search by number or name" />
        <Field id={`${uid}-tol`} label="Largest leftover that may be closed as tolerance" hint="0 turns it off."><input id={`${uid}-tol`} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} className={fieldClass} autoComplete="off" /></Field>
      </div>
      <button type="submit" className={primaryClass} disabled={busy}>Save</button>
    </form>
  );
}

