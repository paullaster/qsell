'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { use, useId, useState } from 'react';
import {
  approveContractAction,
  recallContractAction,
  cancelContractAction,
  closeContractAction,
  saveContractHeaderAction,
  sendBackContractAction,
  submitContractAction,
  type contractAction,
} from '@/server/domains/vendors/contract-actions';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { CONTRACT_STATUS } from '@/lib/vendor-contract';
import { useCompanyCurrency } from '@/components/company-currency';
import { ContractCallOff } from './ContractCallOff';
import { ApproverStanding } from '@/components/ui/ApproverStanding';
import { ContractLinesWorkspace } from './ContractLinesWorkspace';
import type { Choice } from '@/lib/payment-options';
import { SeparationNote } from '@/components/ui/SeparationNote';
import { separationState } from '@/lib/separation';
import { Chip, Field, LoadFailed, Message, PageHeader, attempt, buttonClass, cardClass, fieldClass, primaryClass, type Notice } from '@/components/ui/screen-kit';
import { useWhen } from '@/components/business-time';

type Data = Extract<Awaited<ReturnType<typeof contractAction>>, { ok: true }>['data'];
type Result = { ok: true; data?: unknown } | { ok: false; error: string };
const EVENT_WORDS: Record<string, string> = { created: 'Written', submitted: 'Sent for approval', approved: 'Approved', sent_back: 'Sent back', closed: 'Closed', cancelled: 'Cancelled' };

export function ContractClient({ viewPromise }: { viewPromise: ReturnType<typeof contractAction> }) {
  const res = use(viewPromise);
  return res.ok ? <View key={res.data.found?.contract.id ?? 'new'} data={res.data} /> : <LoadFailed error={res.error} />;
}

function View({ data }: { data: Data }) {
  const when = useWhen();
  const uid = useId();
  const router = useRouter();
  const found = data.found;
  const c = found?.contract ?? null;
  const mine = c === null || c.createdBy === data.me;
  const editing = data.can.create && mine && (c === null || c.status === 'draft');
  const [title, setTitle] = useState(c?.title ?? '');
  const [vendor, setVendor] = useState<Choice | null>(c === null || found === null ? null : { id: c.vendorId, label: found.vendor });
  const [category, setCategory] = useState<Choice | null>(c === null || found === null ? null : { id: c.categoryId, label: found.category });
  const base = useCompanyCurrency();
  const startCurrency = c?.currency ?? base;
  const [currency, setCurrency] = useState<Choice | null>(startCurrency === null ? null : { id: startCurrency, label: startCurrency });
  const [validFrom, setValidFrom] = useState(c?.validFrom ?? data.today);
  const [validTo, setValidTo] = useState(c?.validTo ?? '');
  const [maxValue, setMaxValue] = useState(c?.maxValue ?? '');
  const [terms, setTerms] = useState(c?.terms ?? '');
  const [text, setText] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const act = async (call: Promise<Result>, done: string, to?: (data: unknown) => string) => {
    setBusy(true);
    setNotice(null);
    const res = await attempt(call);
    setBusy(false);
    if (!res.ok) {
      setNotice({ kind: 'error', text: res.error });
      return;
    }
    setNotice({ kind: 'ok', text: done });
    if (to !== undefined) router.push(to(res.data));
    else router.refresh();
  };
  const header = { vendorId: vendor?.id ?? '', categoryId: category?.id ?? '', title, currency: currency?.id ?? '', validFrom, validTo, maxValue, terms };
  const save = async (andSend: boolean) => {
    setBusy(true);
    setNotice(null);
    const res = await attempt(saveContractHeaderAction(c?.id ?? null, header));
    if (!res.ok) {
      setBusy(false);
      setNotice({ kind: 'error', text: res.error });
      return;
    }
    if (andSend) {
      const sent = await attempt(submitContractAction(res.data.id));
      if (!sent.ok) {
        setBusy(false);
        setNotice({ kind: 'error', text: sent.error });
        return;
      }
    }
    setBusy(false);
    if (c === null) router.push(`/admin/vendors/contracts/${res.data.id}`);
    else {
      setNotice({ kind: 'ok', text: andSend ? 'Sent for approval.' : 'The details are saved.' });
      router.refresh();
    }
  };
  const status = c === null ? null : CONTRACT_STATUS[c.status];
  const iWrote = c !== null && c.createdBy === data.me;
  return (
    <div className="w-full space-y-5">
      <PageHeader title={c === null ? 'New vendor contract' : `Contract ${c.number ?? '(draft)'}`} intro={<span className="flex flex-wrap items-center gap-2">{status === null ? null : <Chip tone={status.tone}>{status.label}</Chip>}{found === null ? null : <span>{found.vendor} · {c?.validFrom} to {c?.validTo}</span>}</span>} actions={<Link href="/admin/vendors/contracts" className={buttonClass}>All contracts</Link>} />
      <Message notice={notice} />
      {c?.rejectReason == null ? null : <p role="status" className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-fg">Sent back: {c.rejectReason}</p>}
      <form className={`${cardClass} space-y-4`} aria-label="Contract" onSubmit={(e) => e.preventDefault()}>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field id={`${uid}-t`} label="Title"><input id={`${uid}-t`} value={title} maxLength={150} disabled={!editing} onChange={(e) => setTitle(e.target.value)} className={fieldClass} autoComplete="off" /></Field>
          <ChoicePicker label="Vendor" source="vendors" createHref="/admin/vendors/new" createdKind="vendor" createLabel="Add a vendor" listHref="/admin/vendors/browse" listLabel="View all vendors" choice={vendor} onChoice={setVendor} disabled={!editing} required clearable={false} placeholder="Search by name or number" />
          <ChoicePicker label="Category" source="procurement-categories" choice={category} onChoice={setCategory} disabled={!editing} required clearable={false} placeholder="Choose the category…" />
          <ChoicePicker label="Currency" source="rfq-currencies" choice={currency} onChoice={setCurrency} disabled={!editing} required clearable={false} placeholder="Choose the currency…" />
          <Field id={`${uid}-f`} label="First day"><input id={`${uid}-f`} type="date" value={validFrom} disabled={!editing} onChange={(e) => setValidFrom(e.target.value)} className={fieldClass} /></Field>
          <Field id={`${uid}-v`} label="Last day"><input id={`${uid}-v`} type="date" value={validTo} disabled={!editing} onChange={(e) => setValidTo(e.target.value)} className={fieldClass} /></Field>
          <Field id={`${uid}-m`} label="Most all orders may come to (optional)" hint="With tax. Leave empty for no ceiling."><input id={`${uid}-m`} inputMode="decimal" value={maxValue} disabled={!editing} onChange={(e) => setMaxValue(e.target.value)} className={fieldClass} autoComplete="off" /></Field>
        </div>
        <Field id={`${uid}-tm`} label="Terms (optional)"><input id={`${uid}-tm`} value={terms} maxLength={4000} disabled={!editing} onChange={(e) => setTerms(e.target.value)} className={fieldClass} autoComplete="off" /></Field>
        {editing ? (
          <div className="flex flex-wrap gap-2">
            <button type="button" className={c === null ? primaryClass : buttonClass} disabled={busy} onClick={() => void save(false)}>{c === null ? 'Save and add the items' : 'Save the details'}</button>
          </div>
        ) : null}
      </form>

      {c === null ? null : (
        <section className={`${cardClass} space-y-3`} aria-label="What is agreed">
          <h2 className="text-sm font-bold text-fg-strong">What is agreed{found === null || found.lineCount === 0 ? '' : ` · ${found.lineCount.toLocaleString('en')} ${found.lineCount === 1 ? 'item' : 'items'}`}</h2>
          <ContractLinesWorkspace id={c.id} editable={editing} refreshKey={refresh} currency={c.currency} />
          {editing ? (
            <div className="flex flex-wrap gap-2">
              <button type="button" className={primaryClass} disabled={busy} onClick={() => void save(true)}>Send for approval</button>
              <button type="button" className={buttonClass} disabled={busy} onClick={() => setRefresh((n) => n + 1)}>Show the items again</button>
            </div>
          ) : null}
        </section>
      )}

      {c?.status === 'pending_approval' && data.standing !== null ? (
        <section className={`${cardClass} space-y-2`} aria-label="Waiting for approval">
          <ApproverStanding standing={data.standing} canRecall={data.can.create && iWrote} recall={() => recallContractAction(c.id)} />
        </section>
      ) : null}

      {c?.status === 'pending_approval' && data.can.approve && data.standing?.state !== 'waiting' ? (
        <section className={`${cardClass} space-y-2`} aria-label="Decide">
          {data.separation === null ? null : <SeparationNote sep={data.separation} did="wrote this contract" verb="approve" />}
          {data.separation !== null && separationState(data.separation) === 'button' ? <button type="button" className={primaryClass} disabled={busy} onClick={() => void act(approveContractAction(c.id), 'Approved. The contract is in force.')}>Approve</button> : null}
          {data.separation !== null && separationState(data.separation) !== 'waiting' && !(data.separation.own && !data.separation.allowed) ? (
            <div className="flex flex-wrap items-end gap-2">
              <Field id={`${uid}-sb`} label="Or send it back, saying why"><input id={`${uid}-sb`} value={text} maxLength={400} onChange={(e) => setText(e.target.value)} className={fieldClass} autoComplete="off" /></Field>
              <button type="button" className={buttonClass} disabled={busy || text.trim() === ''} onClick={() => void act(sendBackContractAction(c.id, text), 'Sent back.')}>Send back</button>
            </div>
          ) : null}
        </section>
      ) : null}

      {found !== null && c?.status === 'active' ? (
        <>
          <p className="text-sm text-fg">Ordered so far: <span className="font-semibold tabular-nums">{found.usedValue} {c.currency}</span></p>
          {data.can.callOff ? <ContractCallOff contractId={c.id} currency={c.currency} ceiling={found.leftValue} /> : null}
        </>
      ) : null}

      {c !== null && (c.status === 'active' || c.status === 'draft' || c.status === 'pending_approval') && ((c.status === 'active' && data.can.close) || (c.status !== 'active' && data.can.create && iWrote)) ? (
        <section className={`${cardClass} flex flex-wrap items-end gap-2`} aria-label="End the contract">
          <Field id={`${uid}-cx`} label={c.status === 'active' ? 'Why is it closed?' : 'Why cancel it?'}><input id={`${uid}-cx`} value={text} maxLength={400} onChange={(e) => setText(e.target.value)} className={fieldClass} autoComplete="off" /></Field>
          <button type="button" className={buttonClass} disabled={busy || text.trim() === ''} onClick={() => void act(c.status === 'active' ? closeContractAction(c.id, text) : cancelContractAction(c.id, text), c.status === 'active' ? 'Closed. No more orders can be called off.' : 'Cancelled.')}>{c.status === 'active' ? 'Close the contract' : 'Cancel the contract'}</button>
        </section>
      ) : null}

      {found === null ? null : (
        <section className={cardClass} aria-label="History">
          <h2 className="text-sm font-bold text-fg-strong">History</h2>
          <ol className="mt-1 space-y-1 text-sm text-fg">{found.events.map((e) => <li key={e.id}>{EVENT_WORDS[e.event] ?? e.event} <span className="text-xs text-fg-muted">· {e.who ?? 'System'} · {when(e.at)}</span>{e.reason === null || e.reason === '' ? null : <span className="block text-xs text-fg-muted">{e.reason}</span>}</li>)}</ol>
        </section>
      )}
    </div>
  );
}
