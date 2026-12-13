'use client';

import { use, useId, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createReceiptAction, type receiptFormOptionsAction, type receiptPresetCustomerAction } from '@/server/domains/finance/receivables/actions';
import type { walletFormOptionsAction } from '@/server/domains/finance/wallet-actions';
import { InvoiceAllocator } from './InvoiceAllocator';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { fromCents, planWithRest, toCents, type OpenInvoiceView } from '@/lib/receipt-detail';
import { amountHint, customerStanding, isForeign, methodTraits, postOptions, receiptInput, receiptProblem, receiptRoute, type ReceiptForm } from '@/lib/receipt-form';
import type { Choice } from '@/lib/payment-options';
import { useCustomerCreated } from '@/components/admin/customer-created';
import { Chip, Field, LoadFailed, Message, PageHeader, buttonClass, cardClass, fieldClass, money, primaryClass, today, type Notice, attempt } from './ui';

type Wallet = { enabled: boolean; label: string; canDeposit: boolean } | null;

interface Props {
  optionsPromise: ReturnType<typeof receiptFormOptionsAction>;
  presetPromise: Promise<Awaited<ReturnType<typeof receiptPresetCustomerAction>> | null>;
  walletPromise: ReturnType<typeof walletFormOptionsAction>;
}

export function NewReceiptClient({ optionsPromise, presetPromise, walletPromise }: Props) {
  const options = use(optionsPromise);
  const preset = use(presetPromise);
  const wallet = use(walletPromise);
  if (!options.ok) return <LoadFailed error={options.error} />;
  return <NewReceiptView baseCurrency={options.data.baseCurrency} presetCustomer={preset?.ok === true ? preset.data : null} wallet={wallet.ok ? wallet.data : null} />;
}

function NewReceiptView({ baseCurrency, presetCustomer, wallet }: { baseCurrency: string; presetCustomer: Choice | null; wallet: Wallet }) {
  const uid = useId();
  const router = useRouter();
  const [customer, setCustomer] = useState<Choice | null>(presetCustomer);
  useCustomerCreated(setCustomer);
  const [method, setMethod] = useState<Choice | null>(null);
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(today());
  const [reference, setReference] = useState('');
  const [payer, setPayer] = useState('');
  const [cheque, setCheque] = useState({ chequeNo: '', bank: '', drawer: '', chequeDate: '' });
  const [narration, setNarration] = useState('');
  const [rate, setRate] = useState('');
  const [allocate, setAllocate] = useState<'oldest_first' | 'none' | 'choose'>('oldest_first');
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [restOldest, setRestOldest] = useState(true);
  const [open, setOpen] = useState<OpenInvoiceView[]>([]);
  const [deposit, setDeposit] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const idem = useRef<string | null>(null);

  const traits = methodTraits(method?.meta);
  const foreign = isForeign(traits, baseCurrency);
  // Named invoices get what was typed; what is left of the receipt goes to the other open invoices, oldest first, unless the person turns that off.
  const plan = useMemo(() => planWithRest(open, typed, amount === '' ? '0' : amount, restOldest), [open, typed, amount, restOldest]);
  const form: ReceiptForm = {
    customerId: customer?.id ?? null, methodId: method?.id ?? null, traits, amount, date, reference, payer, cheque, narration, rate, deposit, allocate, chosen: plan.merged,
  };
  const currency = traits?.currency ?? baseCurrency;

  const submit = async (post: boolean) => {
    const problem = receiptProblem(form, post);
    if (problem !== null) {
      setNotice({ kind: 'error', text: problem });
      return;
    }
    // One key per form, made when first needed, so a retry of the same receipt cannot make two.
    idem.current ??= crypto.randomUUID();
    setBusy(true);
    setNotice(null);
    const created = await attempt(createReceiptAction(receiptInput(form, idem.current, baseCurrency), postOptions(form, post)));
    if (!created.ok) {
      setBusy(false);
      setNotice({ kind: 'error', text: created.error });
      return;
    }
    router.push(receiptRoute(created.data.id, post ? created.data.postError : null));
  };

  const canDeposit = wallet !== null && wallet.enabled && wallet.canDeposit;
  const modes: { id: 'oldest_first' | 'choose' | 'none' | 'deposit'; title: string; text: string }[] = [
    { id: 'oldest_first', title: 'Oldest invoices first', text: 'Settles the oldest unpaid first.' },
    { id: 'choose', title: 'I choose the invoices', text: 'Name each invoice and amount.' },
    { id: 'none', title: 'Keep it on the account', text: 'Settles nothing now.' },
    ...(canDeposit ? [{ id: 'deposit' as const, title: 'Advance deposit', text: `Kept whole in the ${wallet.label.toLowerCase()}.` }] : []),
  ];
  const picked = deposit ? 'deposit' : allocate;
  const pick = (id: 'oldest_first' | 'choose' | 'none' | 'deposit') => {
    setDeposit(id === 'deposit');
    if (id !== 'deposit') setAllocate(id);
  };

  return (
    <div className="w-full space-y-4">
      <PageHeader title="New receipt" intro="Record money a customer has paid. Nothing reaches the books until the receipt is posted." />
      <Message notice={notice} />
      <form aria-label="New receipt" onSubmit={(e) => { e.preventDefault(); void submit(false); }} className="space-y-4">
        <section aria-label="The payment" className={`${cardClass} space-y-3`}>
          <div className="grid grid-cols-1 items-start gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="space-y-1 lg:col-span-2">
              <ChoicePicker label="Customer" source="receipt-customers" choice={customer} onChoice={setCustomer} clearable={false} required placeholder="Type a name, number, phone or email" listHref="/admin/customers/list" listLabel="View all customers" createHref="/admin/customers/new" createLabel="+ Create a customer" />
              {customer !== null ? <p className="text-xs text-fg-muted">{customerStanding(customer.meta, money)}</p> : null}
            </div>
            <ChoicePicker label="Payment method" source="receipt-methods" choice={method} onChoice={setMethod} clearable={false} required placeholder="How did the customer pay?" />
            <Field id={`${uid}-amount`} label={`Amount${traits !== null && traits.currency !== '' ? ` (${traits.currency})` : ''}`} hint={amountHint(traits)}>
              <input id={`${uid}-amount`} value={amount} onChange={(e) => setAmount(e.target.value)} className={`${fieldClass} text-base font-semibold tabular-nums`} inputMode="decimal" required placeholder="0.00" autoComplete="off" />
            </Field>
            <Field id={`${uid}-date`} label="Date paid">
              <input id={`${uid}-date`} type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} className={fieldClass} required />
            </Field>
            <Field
              id={`${uid}-ref`}
              label={`Payment reference${traits?.requiresReference === true ? '' : ' (optional)'}`}
              hint={traits?.requiresReference === true ? 'The M-Pesa code, bank reference or slip number. The same reference cannot be recorded twice.' : undefined}
            >
              <input id={`${uid}-ref`} value={reference} onChange={(e) => setReference(e.target.value)} className={fieldClass} required={traits?.requiresReference === true} autoComplete="off" />
            </Field>
            <Field id={`${uid}-payer`} label="Paid by (if not the customer)">
              <input id={`${uid}-payer`} value={payer} onChange={(e) => setPayer(e.target.value)} className={fieldClass} autoComplete="off" />
            </Field>
            <Field id={`${uid}-note`} label="Notes (optional)">
              <input id={`${uid}-note`} value={narration} onChange={(e) => setNarration(e.target.value)} className={fieldClass} maxLength={500} autoComplete="off" />
            </Field>
            {foreign ? (
              <Field id={`${uid}-rate`} label={`Exchange rate to ${baseCurrency}`} hint={`How many ${baseCurrency} one ${traits?.currency ?? ''} is worth today.`}>
                <input id={`${uid}-rate`} value={rate} onChange={(e) => setRate(e.target.value)} className={fieldClass} inputMode="decimal" required />
              </Field>
            ) : null}
          </div>

          {traits?.requiresCounterparty === true ? (
            <fieldset className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <legend className="mb-1 text-xs font-semibold text-fg">Cheque details</legend>
              <Field id={`${uid}-chq`} label="Cheque number"><input id={`${uid}-chq`} value={cheque.chequeNo} onChange={(e) => setCheque({ ...cheque, chequeNo: e.target.value })} className={fieldClass} required autoComplete="off" /></Field>
              <Field id={`${uid}-chqdate`} label="Date on the cheque"><input id={`${uid}-chqdate`} type="date" value={cheque.chequeDate} onChange={(e) => setCheque({ ...cheque, chequeDate: e.target.value })} className={fieldClass} /></Field>
              <Field id={`${uid}-chqbank`} label="Drawer's bank"><input id={`${uid}-chqbank`} value={cheque.bank} onChange={(e) => setCheque({ ...cheque, bank: e.target.value })} className={fieldClass} required autoComplete="off" /></Field>
              <Field id={`${uid}-chqdrawer`} label="Drawer (who wrote it)"><input id={`${uid}-chqdrawer`} value={cheque.drawer} onChange={(e) => setCheque({ ...cheque, drawer: e.target.value })} className={fieldClass} required autoComplete="off" /></Field>
            </fieldset>
          ) : null}

        </section>

        <section aria-label="Where the money goes" className={`${cardClass} space-y-3`}>
          {deposit ? (
            <p className="text-sm text-fg-muted">An advance deposit is kept whole on the customer&apos;s account. It settles no invoice.</p>
          ) : (
            <>
              <div role="radiogroup" aria-label="How to settle invoices" className={`grid grid-cols-1 gap-2 sm:grid-cols-2 ${modes.length === 4 ? 'lg:grid-cols-4' : 'lg:grid-cols-3'}`}>
                {modes.map((m) => (
                  <label key={m.id} className={`flex min-h-10 cursor-pointer flex-col gap-0.5 rounded-xl border px-3 py-2 text-left ${picked === m.id ? 'border-indigo-500 bg-indigo-500/10' : 'border-line bg-surface hover:bg-hover'}`}>
                    <span className="flex items-center gap-2 text-sm font-semibold text-fg-strong">
                      <input type="radio" name={`${uid}-alloc`} checked={picked === m.id} onChange={() => pick(m.id)} className="h-4 w-4" />
                      {m.title}
                    </span>
                    <span className="text-xs text-fg-muted">{m.text}</span>
                  </label>
                ))}
              </div>

              {allocate === 'choose' && customer === null ? <p className="text-sm text-fg-muted">Choose the customer first.</p> : null}
              {allocate === 'choose' && customer !== null ? (
                <div className="space-y-3">
                  <label className="flex min-h-10 items-center gap-2 text-sm text-fg">
                    <input type="checkbox" checked={restOldest} onChange={(e) => setRestOldest(e.target.checked)} className="h-4 w-4" />
                    <span>Put what is left of the receipt on the customer&apos;s other unpaid invoices, oldest first.</span>
                  </label>
                  <InvoiceAllocator customerId={customer.id} available={amount === '' ? '0' : amount} currency={currency} amounts={typed} onAmounts={setTyped} onLoaded={setOpen} auto={plan.auto} scrollList compact />
                </div>
              ) : null}
            </>
          )}

          {traits?.requiresEvidence === true ? (
            <p className="flex items-start gap-2 text-sm text-amber-700">
              <Chip tone="amber">Evidence needed</Chip>
              <span>This method needs a photo attached before it can be posted. Save the draft, attach it on the next page, then post.</span>
            </p>
          ) : null}

          <div className="sticky bottom-0 -mx-4 -mb-4 flex flex-wrap items-center justify-between gap-3 rounded-b-xl border-t border-line bg-surface-raised px-4 py-3 sm:-mx-5 sm:-mb-5 sm:px-5">
            {allocate === 'choose' && !deposit ? (
              <dl className="flex flex-wrap gap-x-6 gap-y-1 text-xs" aria-live="polite">
                <div className="flex gap-1.5"><dt className="text-fg-muted">You chose</dt><dd className={`font-bold tabular-nums ${plan.typedCents > toCents(amount === '' ? '0' : amount) ? 'text-red-700' : 'text-fg-strong'}`}>{money(fromCents(plan.typedCents))}{plan.typedCents > toCents(amount === '' ? '0' : amount) ? ' (more than the receipt)' : ''}</dd></div>
                <div className="flex gap-1.5"><dt className="text-fg-muted">Oldest first</dt><dd className="font-bold tabular-nums text-fg-strong">{money(fromCents(plan.autoCents))}</dd></div>
                <div className="flex gap-1.5"><dt className="text-fg-muted">Stays on account</dt><dd className="font-bold tabular-nums text-fg-strong">{money(fromCents(plan.left))}</dd></div>
              </dl>
            ) : <span />}
            <div className="flex flex-wrap gap-2">
              <button type="submit" className={buttonClass} disabled={busy || customer === null || method === null}>Save as draft</button>
              <button type="button" className={primaryClass} disabled={busy || customer === null || method === null || traits?.requiresEvidence === true} onClick={() => void submit(true)}>
                {busy ? 'Saving…' : 'Save and post'}
              </button>
            </div>
          </div>
        </section>
      </form>
    </div>
  );
}
