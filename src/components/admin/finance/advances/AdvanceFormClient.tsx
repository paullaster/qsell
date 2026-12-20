'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { use, useId, useState } from 'react';
import { saveAdvanceAction, type advanceStartAction } from '@/server/domains/finance/advances/advance-actions';
import { ADVANCE_KIND, ADVANCE_KIND_HINT, ADVANCE_PURPOSE, ADVANCE_PURPOSE_HINT, amountChoices, checkPurpose, checkStaffAdvance, checkSupplierAdvance, type AdvancePurpose, instalmentOf, limitOf, startingKind, type AdvanceKind } from '@/lib/advance-payment';
import type { Choice } from '@/lib/payment-options';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { SegmentedChoice } from '@/components/ui/SegmentedChoice';
import { RouteModal } from '@/components/admin/RouteModal';
import { Field, LoadFailed, Message, PageHeader, attempt, buttonClass, cardClass, fieldClass, money, primaryClass, type Notice } from '@/components/ui/screen-kit';

type Answer = Awaited<ReturnType<typeof advanceStartAction>>;
type Start = Extract<Answer, { ok: true }>['data'];

export function AdvanceFormClient({ startPromise, kindPromise, variant }: { startPromise: Promise<Answer>; kindPromise: Promise<string | null>; variant: 'page' | 'modal' }) {
  const res = use(startPromise);
  const kind = use(kindPromise);
  if (!res.ok) return <LoadFailed error={res.error} />;
  return <Form start={res.data} first={kind === 'salary' || kind === 'expense' || kind === 'supplier' ? kind : null} variant={variant} />;
}

function Form({ start, first, variant }: { start: Start; first: AdvanceKind | null; variant: 'page' | 'modal' }) {
  const uid = useId();
  const router = useRouter();
  const order = start.order;
  const orderReady = order !== null && order.ready && !order.taken;
  const [kind, setKind] = useState<AdvanceKind>(startingKind(order !== null, first));
  const [person, setPerson] = useState<Choice | null>(null);
  const [amount, setAmount] = useState(order?.deposit == null ? '' : (order.deposit.cents / 100).toFixed(2));
  const [dueDate, setDueDate] = useState(order?.expected ?? '');
  const [instalments, setInstalments] = useState('3');
  const [reason, setReason] = useState('');
  const [purpose, setPurpose] = useState<AdvancePurpose>('goods');
  const [months, setMonths] = useState('12');
  const [startsOn, setStartsOn] = useState(order?.expected ?? '');
  const [expense, setExpense] = useState<Choice | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const staff = kind !== 'supplier';

  const problems: Partial<Record<string, string>> = staff
    ? checkStaffAdvance({ kind, payeeRef: person?.id ?? '', amount, reason, dueDate, instalments }, start.limits)
    : { ...checkSupplierAdvance(amount, reason), ...checkPurpose({ purpose, months, startsOn, expenseAccountId: expense?.id ?? '' }) };
  const ready = Object.values(problems).every((p) => p === undefined) && (staff || orderReady);

  const close = () => {
    if (variant === 'modal') router.back();
    else router.push('/admin/finance/advances');
  };
  const save = async () => {
    setBusy(true);
    setNotice(null);
    const res = await attempt(saveAdvanceAction(null, { kind, orderId: order?.poId, payeeRef: person?.id, amount, reason, dueDate, instalments, purpose, months, startsOn, expenseAccountId: expense?.id }));
    setBusy(false);
    if (!res.ok) {
      setNotice({ kind: 'error', text: res.error });
      return;
    }
    const made = res.data.id;
    if (variant === 'modal') {
      router.back();
      router.refresh();
    } else router.push(`/admin/finance/advances/${made}`);
  };

  const limit = limitOf(kind, start.limits);
  const hasLimit = limit !== null && Number(limit) > 0;
  const body = (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready) void save();
      }}
      aria-label="New advance payment"
    >
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <div className="md:col-span-2 xl:col-span-4">
          <SegmentedChoice
            label="What the advance is"
            value={kind}
            options={(order !== null ? [{ value: 'supplier' as const, label: ADVANCE_KIND.supplier }] : [{ value: 'expense' as const, label: ADVANCE_KIND.expense }, { value: 'salary' as const, label: ADVANCE_KIND.salary }])}
            onChange={setKind}
          />
          <p className="mt-1.5 text-sm text-fg-muted">{ADVANCE_KIND_HINT[kind]}</p>
        </div>
        {staff ? (
          <div className="md:col-span-2">
            <ChoicePicker label="Paid to" source="advance-staff" choice={person} onChoice={setPerson} placeholder="Search staff by name" />
            {problems.payeeRef !== undefined && person === null && amount !== '' ? <p className="mt-1 text-xs text-red-600 dark:text-red-400">{problems.payeeRef}</p> : null}
          </div>
        ) : (
          <div className="md:col-span-2">
            <dl className="grid grid-cols-2 gap-3 text-sm">
              <div><dt className="text-xs font-semibold text-fg-subtle">Supplier</dt><dd className="mt-0.5 text-fg">{order?.vendorName}</dd></div>
              <div><dt className="text-xs font-semibold text-fg-subtle">Order</dt><dd className="mt-0.5 text-fg">{order?.number} · {order?.currency} {money(order?.ceiling ?? '0')}</dd></div>
            </dl>
          </div>
        )}
        <Field id={`${uid}-amount`} label={`Amount${order === null ? '' : ` (${order.currency})`}`} hint={hasLimit ? `The most is ${money(limit)}` : undefined}>
          <input id={`${uid}-amount`} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} className={`${fieldClass} text-right font-mono`} autoComplete="off" />
        </Field>
        {kind === 'salary' ? (
          <Field id={`${uid}-n`} label="Taken back over" hint={amount !== '' && Number(instalments) > 0 && problems.amount === undefined ? `${instalmentOf(amount, Number(instalments))} each pay period` : 'Pay periods'}>
            <input id={`${uid}-n`} inputMode="numeric" value={instalments} onChange={(e) => setInstalments(e.target.value)} className={`${fieldClass} text-right font-mono`} autoComplete="off" />
          </Field>
        ) : (
          <Field id={`${uid}-due`} label={kind === 'supplier' ? 'Needed by' : 'Needed on'}>
            <input id={`${uid}-due`} type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} className={fieldClass} />
          </Field>
        )}
        <div className="md:col-span-2 xl:col-span-4">
          <Field id={`${uid}-why`} label="What it is for">
            <input id={`${uid}-why`} value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} className={fieldClass} autoComplete="off" />
          </Field>
        </div>
      </div>
      {order !== null ? (
        <div className="flex flex-wrap gap-2" aria-label="Shares of the order">
          {amountChoices(order.ceiling).map((c) => (
            <button key={c.label} type="button" className={buttonClass} onClick={() => setAmount(c.amount)}>{c.label} of the order, {money(c.amount)}</button>
          ))}
        </div>
      ) : null}
      {order?.deposit == null ? null : <p className="text-sm text-fg-muted">{order.deposit.words}</p>}
      {kind === 'supplier' ? (
        <div className="space-y-3">
          <SegmentedChoice label="What it is for" value={purpose} options={(['goods', 'service', 'capital'] as const).map((p) => ({ value: p, label: ADVANCE_PURPOSE[p] }))} onChange={setPurpose} />
          <p className="text-sm text-fg-muted">{ADVANCE_PURPOSE_HINT[purpose]}</p>
          {purpose === 'service' ? (
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
              <Field id={`${uid}-months`} label="Charged over (months)"><input id={`${uid}-months`} inputMode="numeric" value={months} onChange={(e) => setMonths(e.target.value)} className={`${fieldClass} text-right font-mono`} autoComplete="off" /></Field>
              <Field id={`${uid}-starts`} label="First month"><input id={`${uid}-starts`} type="date" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} className={fieldClass} /></Field>
              <div className="md:col-span-2"><ChoicePicker label="Each month is charged to" source="advance-expense-accounts" choice={expense} onChoice={setExpense} placeholder="Search expense accounts" /></div>
            </div>
          ) : null}
        </div>
      ) : null}
      {order !== null && !orderReady ? (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {order.taken ? 'This order already has an advance payment.' : 'This order is not ready for an advance: it must be approved and flagged as needing one.'}
        </p>
      ) : null}
      {staff && !start.ready ? <p role="alert" className="text-sm text-red-600 dark:text-red-400">The account staff advances are kept in is not chosen yet. It can be written now, and must be chosen under Advance rules before it is sent.</p> : null}
      <Message notice={notice} />
      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" className={primaryClass} disabled={busy || !ready}>Save as a draft</button>
        <button type="button" className={buttonClass} onClick={close} disabled={busy}>Close</button>
        {order === null ? <Link href="/admin/vendors/orders" className="ml-auto text-sm text-fg-muted underline underline-offset-2">A supplier advance is written from its order</Link> : null}
      </div>
    </form>
  );

  if (variant === 'modal') {
    return (
      <RouteModal title="New advance payment" onClose={() => router.back()} wide>
        {body}
      </RouteModal>
    );
  }
  return (
    <div className="w-full space-y-4">
      <PageHeader title="New advance payment" />
      <div className={cardClass}>{body}</div>
    </div>
  );
}
