'use client';

import Link from 'next/link';
import { use, useId, useState } from 'react';
import { useRouter } from 'next/navigation';
import { saveCategoryAction, setCategoryStatusAction, type categoriesAction } from '@/server/domains/vendors/prequal-actions';
import { emptyCategory } from '@/lib/prequalification';
import { DataList } from '@/components/ui/data-list/DataList';
import { FilterPanel, QuickViews } from '@/components/ui/data-list/ListParts';
import { InlineConfirm } from '@/components/ui/InlineConfirm';
import { useModalKeys } from '@/components/ui/useModalKeys';
import { Chip, Field, LoadFailed, Message, PageHeader, attempt, buttonClass, fieldClass, primaryClass, type Notice } from '@/components/ui/screen-kit';

type Rows = Extract<Awaited<ReturnType<typeof categoriesAction>>, { ok: true }>['data'];
type Row = Rows[number];

const CAT_STATUS: Record<string, { label: string; tone: 'green' | 'amber' | 'gray' | 'sky' }> = {
  draft: { label: 'Not open yet', tone: 'gray' },
  open: { label: 'Open for applications', tone: 'green' },
  closed: { label: 'Closed', tone: 'amber' },
  archived: { label: 'Archived', tone: 'gray' },
};

const VIEWS = [
  { id: 'live', label: 'Open and being set up' },
  { id: 'closed', label: 'Closed' },
  { id: 'archived', label: 'Archived' },
  { id: 'all', label: 'All' },
] as const;
const inView = (r: Row, v: string): boolean => {
  if (v === 'all') return true;
  if (v === 'live') return r.status === 'open' || r.status === 'draft';
  return r.status === v;
};

export function CategoriesClient({ initialPromise }: { initialPromise: ReturnType<typeof categoriesAction> }) {
  const res = use(initialPromise);
  return res.ok ? <CategoriesView rows={res.data} /> : <LoadFailed error={res.error} />;
}

/**
 * What a vendor can be qualified for, with the size of each: its questions and required documents, who is qualified, how many
 * applications wait, and whether it is taking applications. Opening and closing is done in the row.
 */
function CategoriesView({ rows }: { rows: Rows }) {
  const uid = useId();
  const router = useRouter();
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ code: '', name: '' });
  const [view, setView] = useState('live');
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const dialogRef = useModalKeys<HTMLElement>(() => setAdding(false));
  const needle = search.trim().toLowerCase();
  const shown = [...rows]
    .filter((r) => inView(r, view) && (needle === '' || `${r.name} ${r.code}`.toLowerCase().includes(needle)))
    .sort((a, b) => (a.waiting === b.waiting ? a.name.localeCompare(b.name) : b.waiting - a.waiting));
  const count = (v: string): number => rows.filter((r) => inView(r, v)).length;

  const create = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    const res = await attempt(saveCategoryAction(null, { ...emptyCategory(), ...form }));
    setBusy(false);
    if (!res.ok) {
      setNotice({ kind: 'error', text: res.error });
      return;
    }
    router.push(`/admin/vendors/categories/${res.data.id}`);
  };
  const move = async (r: Row, to: 'open' | 'closed') => {
    setBusy(true);
    setNotice(null);
    const res = await attempt(setCategoryStatusAction(r.id, to));
    setBusy(false);
    if (!res.ok) {
      setNotice({ kind: 'error', text: res.error });
      return;
    }
    setNotice({ kind: 'ok', text: to === 'open' ? `${r.name} is open for applications.` : `${r.name} is closed. No new applications are taken.` });
    router.refresh();
  };

  return (
    <div className="w-full space-y-4">
      <PageHeader
        title="Procurement categories"
        actions={<span className="flex flex-wrap items-center gap-2"><Link href="/admin/vendors/prequalification" className={buttonClass}>Applications</Link><button type="button" className={primaryClass} onClick={() => { setNotice(null); setAdding(true); }}>Add a category</button></span>}
      />
      <QuickViews views={VIEWS.map((v) => ({ id: v.id, label: `${v.label} (${String(count(v.id))})` }))} active={view} onPick={setView} />
      <FilterPanel search={search} onSearch={setSearch} searchPlaceholder="Category name or code" inUse={0} onClear={() => setSearch('')} />
      {adding ? null : <Message notice={notice} />}
      <DataList
        label="Categories"
        rows={shown}
        rowKey={(r) => r.id}
        href={(r) => `/admin/vendors/categories/${r.id}`}
        empty={rows.length === 0 ? 'No categories yet. Add the first one.' : 'No category matches.'}
        columns={[
          { id: 'name', header: 'Category', card: 'title', cell: (r) => <span><span className="font-semibold">{r.name}</span>{r.parent === null ? null : <span className="block text-xs text-fg-muted">Inside {r.parent}</span>}</span> },
          { id: 'code', header: 'Code', width: 'w-[11%]', card: 'subtitle', cell: (r) => <span className="font-mono text-xs">{r.code}</span> },
          { id: 'validity', header: 'Lasts', width: 'w-[8%]', card: 'detail', cell: (r) => `${String(r.validityMonths)} months` },
          { id: 'questions', header: 'Questions', width: 'w-[8%]', align: 'right', card: 'detail', cell: (r) => (r.questions === 0 ? null : String(r.questions)) },
          { id: 'documents', header: 'Documents', width: 'w-[8%]', align: 'right', card: 'detail', cell: (r) => (r.documents === 0 ? null : String(r.documents)) },
          { id: 'qualified', header: 'Qualified', width: 'w-[8%]', align: 'right', card: 'detail', cell: (r) => (r.qualified === 0 ? null : String(r.qualified)) },
          { id: 'waiting', header: 'Waiting', width: 'w-[8%]', align: 'right', card: 'detail', cell: (r) => (r.waiting === 0 ? null : <Link href={`/admin/vendors/prequalification?category=${r.id}&name=${encodeURIComponent(r.name)}`} className="font-semibold text-indigo-600 hover:underline" aria-label={`${String(r.waiting)} applications waiting in ${r.name}`}>{r.waiting}</Link>) },
          { id: 'status', header: 'Status', width: 'w-[14%]', card: 'status', cell: (r) => { const s = CAT_STATUS[r.status] ?? { label: r.status, tone: 'gray' as const }; return <Chip tone={s.tone}>{s.label}</Chip>; } },
          {
            id: 'steps', header: 'Actions', width: 'w-[12%]', align: 'right', card: 'detail',
            cell: (r) => {
              if (r.status === 'open') return <InlineConfirm label={`Close ${r.name}`} action="Close" confirm="Yes, close it" busy={busy} onConfirm={() => void move(r, 'closed')} />;
              if (r.status === 'closed') return <button type="button" className={buttonClass} disabled={busy} onClick={() => void move(r, 'open')} aria-label={`Open ${r.name} for applications`}>Open</button>;
              return null;
            },
          },
        ]}
      />
      {adding ? (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-backdrop/70 p-2 backdrop-blur-sm sm:p-6" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) setAdding(false); }}>
          <section ref={dialogRef} role="dialog" aria-modal="true" aria-label="Add a category" className="w-full max-w-2xl overflow-hidden rounded-2xl border border-line bg-surface-raised shadow-2xl">
            <header className="border-b border-line p-4"><h2 className="font-semibold text-fg-strong">Add a category</h2></header>
            <form onSubmit={(e) => void create(e)} noValidate className="space-y-4 p-4" aria-label="Add a category">
              <Message notice={notice} />
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field id={`${uid}-n`} label="Name"><input id={`${uid}-n`} value={form.name} onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))} className={fieldClass} required maxLength={120} autoComplete="off" /></Field>
                <Field id={`${uid}-c`} label="Code" hint="Capital letters, digits, dots and dashes. It cannot be changed later."><input id={`${uid}-c`} value={form.code} onChange={(e) => setForm((p) => ({ ...p, code: e.target.value.toUpperCase() }))} className={fieldClass} required maxLength={30} autoComplete="off" /></Field>
              </div>
              <div className="flex flex-wrap justify-end gap-2">
                <button type="button" className={buttonClass} disabled={busy} onClick={() => setAdding(false)}>Cancel</button>
                <button type="submit" className={primaryClass} disabled={busy}>{busy ? 'Saving…' : 'Create and set up'}</button>
              </div>
            </form>
          </section>
        </div>
      ) : null}
    </div>
  );
}
