'use client';

import { use, useId, useState } from 'react';
import { saveWithholdingCodeAction, type withholdingCodesAction } from '@/server/domains/vendors/payment-terms-actions';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import type { Choice } from '@/lib/payment-options';
import { DataList, type Column } from '@/components/ui/data-list/DataList';
import { Chip, Field, LoadFailed, Message, PageHeader, attempt, buttonClass, cardClass, fieldClass, primaryClass, type Notice } from '@/components/ui/screen-kit';

type Codes = Extract<Awaited<ReturnType<typeof withholdingCodesAction>>, { ok: true }>['data'];

export function WithholdingCodesClient({ initialPromise }: { initialPromise: ReturnType<typeof withholdingCodesAction> }) {
  const res = use(initialPromise);
  return res.ok ? (
    <div className="w-full space-y-5">
      <PageHeader title="Withholding tax codes" intro="The tax taken from what a vendor is paid, and what it is taken on." />
      <CodesPanel codes={res.data} />
    </div>
  ) : <LoadFailed error={res.error} />;
}

const BASES: Choice[] = [{ id: 'net', label: 'The net amount (before tax)' }, { id: 'gross', label: 'Everything that is paid' }];

function CodesPanel({ codes }: { codes: Codes }) {
  const uid = useId();
  const [rows, setRows] = useState(codes);
  const [editing, setEditing] = useState<string | null>(null);
  const [form, setForm] = useState({ code: '', name: '', ratePercent: '', base: 'net', active: true });
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const edit = (c: Codes[number] | null) => {
    setEditing(c === null ? 'new' : c.id);
    setForm(c === null ? { code: '', name: '', ratePercent: '', base: 'net', active: true } : { code: c.code, name: c.name, ratePercent: c.ratePercent, base: c.base, active: c.active });
    setNotice(null);
  };
  const save = async () => {
    setBusy(true);
    setNotice(null);
    const res = await attempt(saveWithholdingCodeAction(editing === 'new' ? null : editing, form));
    setBusy(false);
    if (!res.ok) {
      setNotice({ kind: 'error', text: res.error });
      return;
    }
    const saved = { id: res.data.id, ...form, base: form.base === 'gross' ? ('gross' as const) : ('net' as const) };
    setRows((r) => (editing === 'new' ? [...r, saved] : r.map((x) => (x.id === saved.id ? saved : x))));
    setEditing(null);
    setNotice({ kind: 'ok', text: 'Saved.' });
  };
  return (
    <section className={`${cardClass} space-y-3`} aria-label="Withholding tax codes">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-bold text-fg-strong">Vendor withholding tax codes</h2>
        <button type="button" className={buttonClass} onClick={() => edit(null)}>Add a code</button>
      </div>
      <p className="text-xs text-fg-muted">A code is a rate and what it is taken on. Give a vendor a code on its card, and tax is withheld from every payment to it.</p>
      <Message notice={notice} />
      <DataList label="Codes" rows={rows} rowKey={(c) => c.id} columns={columns(edit)} empty={<p className="text-sm text-fg-muted">No codes yet.</p>} />
      {editing === null ? null : (
        <form className="space-y-3 rounded-lg border border-line p-3" aria-label="Withholding code" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field id={`${uid}-c`} label="Code"><input id={`${uid}-c`} value={form.code} maxLength={20} onChange={(e) => setForm((f) => ({ ...f, code: e.target.value }))} className={fieldClass} autoComplete="off" /></Field>
            <Field id={`${uid}-n`} label="Name"><input id={`${uid}-n`} value={form.name} maxLength={120} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} className={fieldClass} autoComplete="off" /></Field>
            <Field id={`${uid}-r`} label="Rate (%)"><input id={`${uid}-r`} inputMode="decimal" value={form.ratePercent} onChange={(e) => setForm((f) => ({ ...f, ratePercent: e.target.value }))} className={fieldClass} autoComplete="off" /></Field>
            <ChoicePicker label="Taken on" source="withholding-bases" choice={BASES.find((b) => b.id === form.base) ?? null} onChoice={(c) => setForm((f) => ({ ...f, base: c?.id ?? 'net' }))} placeholder="Choose" />
          </div>
          <label className="flex items-center gap-2 text-sm text-fg"><input type="checkbox" className="h-4 w-4" checked={form.active} onChange={(e) => setForm((f) => ({ ...f, active: e.target.checked }))} />In use</label>
          <div className="flex gap-2"><button type="submit" className={primaryClass} disabled={busy}>Save the code</button><button type="button" className={buttonClass} onClick={() => setEditing(null)}>Cancel</button></div>
        </form>
      )}
    </section>
  );
}


const columns = (edit: (c: Codes[number]) => void): Column<Codes[number]>[] => [
  { id: 'code', header: 'Code', card: 'title', cell: (c) => <span className="font-semibold">{c.code}</span> },
  { id: 'name', header: 'Name', cell: (c) => c.name },
  { id: 'rate', header: 'Rate', align: 'right', cell: (c) => `${c.ratePercent}%` },
  { id: 'base', header: 'Taken on', cell: (c) => (c.base === 'net' ? 'The net amount' : 'What is paid') },
  { id: 'active', header: 'In use', card: 'status', cell: (c) => (c.active ? null : <Chip tone="gray">Off</Chip>) },
  { id: 'edit', header: '', card: 'end', align: 'right', cell: (c) => <button type="button" className={buttonClass} onClick={() => edit(c)} aria-label={`Edit code ${c.code}`}>Edit</button> },
];
