'use client';

import { use, useEffect, useId, useState } from 'react';
import { addCategoryAction, categoriesAction, setCategoryActiveAction } from '@/server/domains/crm/knowledge-actions';
import { Chip, Field, LoadFailed, Message, attempt, buttonClass, cardClass, fieldClass, primaryClass, type Notice } from '@/components/ui/screen-kit';

type Loaded = Extract<Awaited<ReturnType<typeof categoriesAction>>, { ok: true }>['data'];

export function ArticleCategoriesPanel({ firstPromise }: { firstPromise: ReturnType<typeof categoriesAction> }) {
  const res = use(firstPromise);
  return res.ok ? <Panel initial={res.data} /> : <LoadFailed error={res.error} />;
}

function Panel({ initial }: { initial: Loaded }) {
  const uid = useId();
  const [rows, setRows] = useState(initial);
  const [name, setName] = useState('');
  const [notice, setNotice] = useState<Notice>(null);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    if (reload === 0) return;
    let current = true;
    void attempt(categoriesAction()).then((r) => {
      if (current && r.ok) setRows(r.data);
    });
    return () => {
      current = false;
    };
  }, [reload]);
  const run = async (call: Promise<{ ok: boolean; error?: string }>, done: string, after?: () => void) => {
    setNotice(null);
    const r = await attempt(call);
    if (r.ok) {
      setNotice({ kind: 'ok', text: done });
      after?.();
      setReload((n) => n + 1);
    } else setNotice({ kind: 'error', text: 'error' in r && r.error !== undefined ? r.error : 'That did not work.' });
  };
  return (
    <section className={`${cardClass} space-y-3`} aria-label="Help article categories">
      <h2 className="text-base font-bold text-fg-strong">Help article categories</h2>
      <Message notice={notice} />
      <ul className="space-y-1.5">
        {rows.map((c) => (
          <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line px-3 py-2 text-sm">
            <span>{c.name} {c.isActive ? null : <Chip tone="gray">Not used</Chip>}</span>
            <button type="button" className={buttonClass} onClick={() => void run(setCategoryActiveAction({ id: c.id, active: !c.isActive }), c.isActive ? `${c.name} is no longer offered.` : `${c.name} is offered again.`)}>{c.isActive ? 'Stop using' : 'Use again'}</button>
          </li>
        ))}
      </ul>
      <form className="flex flex-wrap items-end gap-2" aria-label="Add a category" onSubmit={(e) => { e.preventDefault(); void run(addCategoryAction({ name }), `${name} was added.`, () => setName('')); }}>
        <div className="min-w-48 flex-1"><Field id={`${uid}-c`} label="New category"><input id={`${uid}-c`} className={fieldClass} value={name} onChange={(e) => setName(e.target.value)} maxLength={80} autoComplete="off" /></Field></div>
        <button type="submit" className={primaryClass}>Add</button>
      </form>
    </section>
  );
}
