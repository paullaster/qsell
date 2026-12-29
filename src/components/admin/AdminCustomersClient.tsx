'use client';

import { useKraEnabled, useTaxAuthority } from '@/components/tax-authority';
import { use, useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { CustomerLedgerEntryRow, CustomerRow } from '@/server/db/drizzle/schema';
import {
  type CustomerCard,
  type customerCardAction,
  type customerFieldsAction,
  customerLedgerAction,
  deleteCustomerAction,
  receivePaymentAction,
  saveCustomerAction,
} from '@/server/domains/customers/manage-actions';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { PostingGroupChoice, placeNewInGroup } from './finance/PostingGroupChoice';
import { PostingGroupField } from './finance/PostingGroupField';
import { CustomerShelfLifeField } from '@/components/admin/CustomerShelfLifeField';
import { CustomerGroupsField } from './pricing/CustomerGroupsField';
import { InlineConfirm } from '@/components/ui/InlineConfirm';
import {
  attempt,
  buttonClass,
  Field,
  fieldClass,
  LoadFailed,
  Message,
  primaryClass,
  type Notice,
} from '@/components/ui/screen-kit';
import { accountTypeOf, blockOf, labelOfAccountType, labelOfBlock } from '@/lib/customer-forms';
import {
  cardFrom,
  emptyCard,
  money,
  profileChoice,
  selectedToProjection,
  withAccountType,
  withProfile,
  type CardField,
  type CardForm,
} from '@/lib/customer-card';
import {
  CUSTOMER_SHORTCUT_CREATED,
  type CustomerShortcutDetail,
} from '@/components/admin/customer-shortcuts';
import { has } from '@/lib/values';
import type { Choice } from '@/lib/payment-options';
import { DimensionFields } from './customers/DimensionFields';

interface EditProps {
  fieldsPromise: ReturnType<typeof customerFieldsAction>;
  canEditPromise: Promise<boolean>;
  cardPromise: ReturnType<typeof customerCardAction>;
}

export function AdminCustomerEditClient({ fieldsPromise, canEditPromise, cardPromise }: EditProps) {
  const fields = use(fieldsPromise);
  const canEdit = use(canEditPromise);
  const card = use(cardPromise);
  if (!fields.ok) return <LoadFailed error={fields.error} />;
  if (!card.ok) return <LoadFailed error={card.error} />;
  return (
    <Customers initialFields={fields.data} canEdit={canEdit} initialCard={card.data} />
  );
}

const numberOrZero = (text: string): number => (text.trim() === '' ? 0 : Number(text));

function Customers({
  initialFields,
  canEdit: _canEdit,
  initialCard,
}: {
  initialFields: CardField[];
  canEdit: boolean;
  initialCard: CustomerCard;
}) {
  const authority = useTaxAuthority();
  const kra = useKraEnabled();
  const router = useRouter();
  const [fields, setFields] = useState(initialFields);
  const [form, setForm] = useState<CardForm | null>(
    cardFrom(initialCard.customer, initialCard.profileLabel, initialFields),
  );
  const [group, setGroup] = useState<Choice | null>(null);
  const [selected, setSelected] = useState<CustomerRow | null>(initialCard.customer);
  const [ledger, setLedger] = useState<CustomerLedgerEntryRow[]>(initialCard.ledger);
  const [paymentAmount, setPaymentAmount] = useState('');
  const [paymentReference, setPaymentReference] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);

  // A profile, dimension or dimension value made in a window over this screen comes back as a choice here.
  useEffect(() => {
    const onCreated = (event: Event) => {
      if (!(event instanceof CustomEvent)) return;
      const detail = event.detail as CustomerShortcutDetail | undefined;
      if (detail === undefined) return;
      if (detail.kind === 'profile') {
        const p = detail.profile;
        setForm((f) => withProfile(f ?? emptyCard(fields), profileChoice(p), fields));
        return;
      }
      if (detail.kind === 'dimension') {
        const { values: _values, ...field } = detail.field;
        setFields((prev) =>
          prev.some((x) => x.fieldName === field.fieldName) ? prev : [...prev, field],
        );
        return;
      }
      setForm((f) => ({
        ...(f ?? emptyCard(fields)),
        dimensions: {
          ...(f ?? emptyCard(fields)).dimensions,
          [detail.fieldName]: detail.value.code,
        },
      }));
    };
    window.addEventListener(CUSTOMER_SHORTCUT_CREATED, onCreated);
    return () => window.removeEventListener(CUSTOMER_SHORTCUT_CREATED, onCreated);
  }, [fields]);

  const set = <K extends keyof CardForm>(key: K, value: CardForm[K]) =>
    setForm((f) => (f === null ? f : { ...f, [key]: value }));

  const save = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    if (form === null) return;
    const cash = form.accountType === 'cash';
    const orNull = (text: string) => (text.trim() === '' ? null : text.trim());
    setBusy(true);
    setNotice(null);
    const res = await attempt(
      saveCustomerAction({
        id: selected?.id,
        profileId: orNull(form.profileId),
        name: form.name,
        email: orNull(form.email),
        phone: orNull(form.phone),
        street: orNull(form.street),
        city: orNull(form.city),
        countyOrState: orNull(form.countyOrState),
        postalCode: orNull(form.postalCode),
        country: orNull(form.country),
        accountType: form.accountType,
        creditLimit: cash ? 0 : numberOrZero(form.creditLimit),
        paymentTermDays: cash ? 0 : numberOrZero(form.paymentTermDays),
        blocked: form.blocked,
        transmitInvoicesToKra: form.transmitInvoicesToKra,
        buyerKraPin: orNull(form.buyerKraPin),
        notes: orNull(form.notes),
        isActive: form.isActive,
        dimensionCodes: selectedToProjection(form.dimensions, fields),
      }),
    );
    setBusy(false);
    if (!res.ok) {
      setNotice({ kind: 'error', text: res.error });
      return;
    }
    const why = selected === null ? await placeNewInGroup('customer', res.data.id, group) : null;
    setGroup(null);
    setNotice(why === null ? { kind: 'ok', text: `${res.data.name} saved.` } : { kind: 'error', text: `${res.data.name} was saved, but the posting group was not set: ${why} Set it from the customer's page.` });
    router.push(`/admin/customers/${res.data.id}`);
    router.refresh();
  };

  const remove = useCallback(
    async (row: CustomerRow) => {
      setBusy(true);
      setNotice(null);
      const res = await attempt(deleteCustomerAction(row.id));
      setBusy(false);
      if (!res.ok) {
        setNotice({ kind: 'error', text: res.error });
        return;
      }
      setNotice({ kind: 'ok', text: `${row.name} deleted.` });
      router.push('/admin/customers/list');
      router.refresh();
    },
    [router],
  );

  const receive = async () => {
    if (selected === null) return;
    setBusy(true);
    setNotice(null);
    const res = await attempt(
      receivePaymentAction(selected.id, Number(paymentAmount), paymentReference),
    );
    setBusy(false);
    if (!res.ok) {
      setNotice({ kind: 'error', text: res.error });
      return;
    }
    setSelected(res.data);
    const fresh = await attempt(customerLedgerAction(res.data.id));
    setLedger(fresh.ok ? fresh.data : []);
    setPaymentAmount('');
    setPaymentReference('');
    setNotice({ kind: 'ok', text: 'Payment posted.' });
  };

  const cardForm =
    form === null ? null : (
      <div className="space-y-4">
        <Message notice={notice} />
        <form
          onSubmit={(e) => void save(e)}
          noValidate
          aria-label={selected === null ? 'New customer card' : 'Customer card'}
          className="space-y-4 rounded-xl border border-line bg-surface-sunken/60 p-4"
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <ChoicePicker
                label="Profile"
                source="customer-profiles"
                choice={
                  has(form.profileId) ? { id: form.profileId, label: form.profileLabel } : null
                }
                onChoice={(c) => setForm((f) => (f === null ? f : withProfile(f, c, fields)))}
                placeholder="No profile"
                createHref="/admin/customer-profiles/new"
                createLabel="+ New profile"
              />
            </div>
            <Field id="card-name" label="Name">
              <input
                id="card-name"
                className={fieldClass}
                value={form.name}
                onChange={(e) => set('name', e.target.value)}
                autoComplete="off"
              />
            </Field>
            <Field id="card-email" label="Email">
              <input
                id="card-email"
                className={fieldClass}
                type="email"
                value={form.email}
                onChange={(e) => set('email', e.target.value)}
                autoComplete="off"
              />
            </Field>
            <Field id="card-phone" label="Phone">
              <input
                id="card-phone"
                className={fieldClass}
                type="tel"
                value={form.phone}
                onChange={(e) => set('phone', e.target.value)}
                autoComplete="off"
              />
            </Field>
            <div className="sm:col-span-2">
              <Field id="card-street" label="Street">
                <input
                  id="card-street"
                  className={fieldClass}
                  value={form.street}
                  onChange={(e) => set('street', e.target.value)}
                  autoComplete="off"
                />
              </Field>
            </div>
            <Field id="card-city" label="City">
              <input
                id="card-city"
                className={fieldClass}
                value={form.city}
                onChange={(e) => set('city', e.target.value)}
                autoComplete="off"
              />
            </Field>
            <Field id="card-county" label="County / region">
              <input
                id="card-county"
                className={fieldClass}
                value={form.countyOrState}
                onChange={(e) => set('countyOrState', e.target.value)}
                autoComplete="off"
              />
            </Field>
            <Field id="card-postal" label="Postal code">
              <input
                id="card-postal"
                className={fieldClass}
                value={form.postalCode}
                onChange={(e) => set('postalCode', e.target.value)}
                autoComplete="off"
              />
            </Field>
            <Field id="card-country" label="Country">
              <input
                id="card-country"
                className={fieldClass}
                value={form.country}
                onChange={(e) => set('country', e.target.value)}
                autoComplete="off"
              />
            </Field>
            <ChoicePicker
              label="Account type"
              source="customer-account-types"
              choice={{ id: form.accountType, label: labelOfAccountType(form.accountType) }}
              onChoice={(c) =>
                setForm((f) => (f === null ? f : withAccountType(f, accountTypeOf(c?.id))))
              }
              clearable={false}
            />
            <Field id="card-limit" label="Credit limit">
              <input
                id="card-limit"
                className={fieldClass}
                type="number"
                min={0}
                inputMode="decimal"
                disabled={form.accountType === 'cash'}
                value={form.accountType === 'cash' ? '0' : form.creditLimit}
                onChange={(e) => set('creditLimit', e.target.value)}
              />
            </Field>
            <Field id="card-terms" label="Payment terms (days)">
              <input
                id="card-terms"
                className={fieldClass}
                type="number"
                min={0}
                inputMode="numeric"
                disabled={form.accountType === 'cash'}
                value={form.accountType === 'cash' ? '0' : form.paymentTermDays}
                onChange={(e) => set('paymentTermDays', e.target.value)}
              />
            </Field>
            <ChoicePicker
              label="Blocked"
              source="customer-blocks"
              choice={{ id: form.blocked, label: labelOfBlock(form.blocked) }}
              onChoice={(c) => set('blocked', blockOf(c?.id))}
              clearable={false}
            />
            <Field id="card-pin" label="Tax PIN">
              <input
                id="card-pin"
                className={`${fieldClass} font-mono`}
                value={form.buyerKraPin}
                onChange={(e) => set('buyerKraPin', e.target.value)}
                placeholder={authority === null ? '' : `e.g. ${authority.taxNumberExample}`}
                autoComplete="off"
              />
            </Field>
            {kra ? (
              <label className="flex min-h-10 cursor-pointer items-center gap-2 text-sm text-fg sm:col-span-2">
                <input
                  type="checkbox"
                  className="h-5 w-5"
                  checked={form.transmitInvoicesToKra}
                  onChange={(e) => set('transmitInvoicesToKra', e.target.checked)}
                />
                Transmit this customer&apos;s invoices to KRA
              </label>
            ) : null}
          </div>
          {form.accountType === 'credit' && Number(form.creditLimit) <= 0 ? (
            <p className="text-xs text-amber-700">
              Credit limit is 0, so this customer cannot be invoiced until you set a limit.
            </p>
          ) : null}
          <DimensionFields
            fields={fields}
            selected={form.dimensions}
            onChange={(name, code) =>
              setForm((f) =>
                f === null ? f : { ...f, dimensions: { ...f.dimensions, [name]: code } },
              )
            }
          />
          {selected === null ? (
            <PostingGroupChoice kind="customer" choice={group} onChoice={setGroup} />
          ) : (
            <PostingGroupField kind="customer" entityId={selected.id} />
          )}
          {selected === null ? null : <CustomerGroupsField key={selected.id} customerId={selected.id} />}
          {selected === null ? null : <CustomerShelfLifeField key={`sl-${selected.id}`} customerId={selected.id} />}
          <div className="flex flex-wrap items-center gap-2">
            <button type="submit" disabled={busy} className={primaryClass}>
              {busy ? 'Saving…' : 'Save customer'}
            </button>
            {selected === null ? null : (
              <InlineConfirm
                label={`Delete ${selected.name}`}
                action="Delete"
                confirm="Delete for good"
                busy={busy}
                onConfirm={() => void remove(selected)}
              />
            )}
            <button
              type="button"
              className={buttonClass}
              onClick={() => router.push(`/admin/customers/${selected?.id ?? ''}`)}
            >
              Close
            </button>
          </div>
          {selected !== null && Number(selected.balance) > 0 ? (
            <div className="flex flex-wrap items-end gap-2 border-t border-line pt-3">
              <Field
                id="pay-amount"
                label={`Receive payment against open balance ${money(selected.balance)}`}
              >
                <input
                  id="pay-amount"
                  className={`${fieldClass} w-40`}
                  type="number"
                  min={0}
                  inputMode="decimal"
                  value={paymentAmount}
                  onChange={(e) => setPaymentAmount(e.target.value)}
                />
              </Field>
              <Field id="pay-reference" label="Transaction reference">
                <input
                  id="pay-reference"
                  className={`${fieldClass} w-48`}
                  value={paymentReference}
                  onChange={(e) => setPaymentReference(e.target.value)}
                  placeholder="Receipt or bank reference"
                  autoComplete="off"
                />
              </Field>
              <button
                type="button"
                disabled={busy}
                onClick={() => void receive()}
                className={buttonClass}
              >
                Post payment
              </button>
            </div>
          ) : null}
          {ledger.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs text-fg">
                <caption className="sr-only">Open items</caption>
                <thead className="text-fg-muted">
                  <tr>
                    <th scope="col" className="py-1">
                      Document
                    </th>
                    <th scope="col">Type</th>
                    <th scope="col">Amount</th>
                    <th scope="col">Remaining</th>
                    <th scope="col">KRA</th>
                  </tr>
                </thead>
                <tbody>
                  {ledger.map((entry) => (
                    <tr key={entry.id} className="border-t border-line">
                      <td className="py-1">{entry.documentNo}</td>
                      <td>{has(entry.description) ? entry.description : entry.documentType}</td>
                      <td>{money(entry.amount)}</td>
                      <td>{money(entry.remainingAmount)}</td>
                      <td>{entry.kraTransmissionStatus}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </form>
      </div>
    );

  return (
    <div className="w-full space-y-4">
      <div>
        <h2 className="text-xl font-semibold text-fg-strong">Edit customer</h2>
        <p className="mt-1 text-sm text-fg-muted">
          Update the card, payment terms, credit limit, and default dimensions for {selected?.name ?? 'this customer'}.
        </p>
      </div>
      {cardForm}
    </div>
  );
}
