'use client';

import Link from 'next/link';
import { use, useId, useState } from 'react';
import { saveControlsAction, type controlsAction } from '@/server/domains/controls/actions';
import { LoadFailed, Message, attempt, cardClass, primaryClass, type Notice } from '@/components/ui/screen-kit';

type Loaded = Awaited<ReturnType<typeof controlsAction>>;

/**
 * The separations of duty of one concern, each switched on or off by the company. A control that is off lets one person do both
 * steps, so it is meant for a business with few people; an approval workflow, where one is set up, decides first.
 */
export function ControlsClient({ promise, title = 'Who may do both steps' }: { promise: Promise<Loaded>; title?: string }) {
  const res = use(promise);
  return res.ok ? <Body rows={res.data} title={title} /> : <LoadFailed error={res.error} />;
}

function Body({ rows, title }: { rows: { key: string; label: string; hint: string; relaxed: boolean }[]; title: string }) {
  const uid = useId();
  const [on, setOn] = useState<Record<string, boolean>>(Object.fromEntries(rows.map((r) => [r.key, r.relaxed])));
  const [saved, setSaved] = useState(on);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const changed = rows.some((r) => on[r.key] !== saved[r.key]);
  const save = async () => {
    setBusy(true);
    setNotice(null);
    const res = await attempt(saveControlsAction(rows.map((r) => ({ key: r.key, relaxed: on[r.key] === true }))));
    setBusy(false);
    if (res.ok) {
      setSaved(on);
      setNotice({ kind: 'ok', text: 'Saved.' });
    } else setNotice({ kind: 'error', text: res.error });
  };
  if (rows.length === 0) return null;
  return (
    <form className={`${cardClass} space-y-3`} aria-label={title} onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <h2 className="text-sm font-bold text-fg-strong">{title}</h2>
      <p className="text-xs text-fg-muted">Where an <Link href="/admin/settings/approvals/workflows" className="font-semibold underline">approval workflow</Link> covers a step, the workflow decides it and a switch here does not apply to that step.</p>
      <Message notice={notice} />
      <div className="grid gap-x-8 gap-y-3 lg:grid-cols-2">
        {rows.map((r) => (
          <label key={r.key} htmlFor={`${uid}-${r.key}`} className="flex min-h-10 items-start gap-2 text-sm text-fg-strong">
            <input id={`${uid}-${r.key}`} type="checkbox" checked={on[r.key] === true} onChange={(e) => setOn({ ...on, [r.key]: e.target.checked })} className="mt-0.5 h-5 w-5" />
            <span>
              {r.label}
              <span className="mt-1 block text-xs text-fg-muted">{r.hint}</span>
            </span>
          </label>
        ))}
      </div>
      <button type="submit" className={primaryClass} disabled={busy || !changed}>{busy ? 'Saving…' : 'Save'}</button>
    </form>
  );
}
