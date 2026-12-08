'use client';

import Link from 'next/link';
import { use, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { postDeliveryAction, postRgnAction, type rgnAction } from '@/server/domains/vendors/rgn-actions';
import type { RgnHeaderForm } from '@/lib/rgn';
import type { Choice } from '@/lib/payment-options';
import { Chip, LoadFailed, Message, PageHeader, attempt, buttonClass, cardClass, primaryClass, type Notice } from '@/components/ui/screen-kit';
import { RgnEditor, type EditorHandle } from './RgnEditorClient';

type Loaded = Awaited<ReturnType<typeof rgnAction>>;

/** One vendor delivery that carried goods for several orders, on one worksheet: one header, a part for each order, one save and one post. The notes go in together or not at all. */
export function DeliveryWorksheetClient({ viewsPromise }: { viewsPromise: Promise<Loaded[]> }) {
  const results = use(viewsPromise);
  const failed = results.find((r) => !r.ok);
  if (failed?.ok === false) return <LoadFailed error={failed.error} />;
  const views = results.flatMap((r) => (r.ok ? [r.data] : []));
  if (views.length < 2) return <LoadFailed error="Choose at least two orders of the same vendor." />;
  if (new Set(views.map((v) => v.po.vendorId)).size > 1) return <LoadFailed error="One delivery comes from one vendor. Choose orders of the same vendor." />;
  if (new Set(views.map((v) => v.po.id)).size !== views.length) return <LoadFailed error="An order can be listed once." />;
  return <Worksheet views={views} />;
}

type View = Extract<Loaded, { ok: true }>['data'];
interface Outcome {
  id: string;
  order: string;
  text: string;
  tone: 'green' | 'amber' | 'red';
}
const TONE_WORDS = { green: 'Posted', amber: 'Waiting', red: 'Not posted' } as const;

function Worksheet({ views }: { views: View[] }) {
  const router = useRouter();
  const first = views[0];
  const [header, setHeader] = useState<RgnHeaderForm>(first?.form ?? { receivedDate: '', deliveryNoteNo: '', vehicle: '', notes: '' });
  const [place, setPlace] = useState<Choice | null>(first === undefined || first.form.locationId === '' || first.place === null ? null : { id: first.place.id, label: first.place.label, meta: { binMode: first.place.binMode } });
  const handles = useRef<(EditorHandle | null)[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const [done, setDone] = useState<Outcome[] | null>(null);

  const saveAll = async (): Promise<{ id: string; order: string }[] | null> => {
    const saved: { id: string; order: string }[] = [];
    let root: string | null = null;
    for (const [i, h] of handles.current.entries()) {
      if (h === null) continue;
      const r = await h.save(root);
      if (r === null) return null;
      if (r === 'skip') continue;
      saved.push({ id: r.id, order: views[i]?.po.number ?? '' });
      root ??= r.id;
    }
    if (saved.length === 0) {
      setNotice({ kind: 'error', text: 'Enter what arrived on at least one line.' });
      return null;
    }
    return saved;
  };
  const saveDrafts = async () => {
    setBusy(true);
    setNotice(null);
    const saved = await saveAll();
    setBusy(false);
    const head = saved?.[0];
    if (head !== undefined) router.push(`/admin/vendors/receipts/${head.id}`);
  };
  const postAll = async () => {
    setBusy(true);
    setNotice(null);
    const saved = await saveAll();
    if (saved === null) {
      setBusy(false);
      return;
    }
    const out: Outcome[] = [];
    const root = saved[0];
    if (saved.length === 1 && root !== undefined) {
      const res = await attempt(postRgnAction(root.id));
      if (!res.ok) out.push({ id: root.id, order: root.order, text: res.error, tone: 'red' });
      else if (res.data.waiting === true) out.push({ id: root.id, order: root.order, text: 'Waiting for a second person.', tone: 'amber' });
      else out.push({ id: root.id, order: root.order, text: `Posted as ${res.data.number}.`, tone: 'green' });
    } else if (root !== undefined) {
      const res = await attempt(postDeliveryAction(root.id));
      if (!res.ok) {
        setNotice({ kind: 'error', text: res.error });
        setBusy(false);
        return;
      }
      const { posted, waiting } = res.data;
      for (const s of saved) {
        const number = posted.find((p) => p.id === s.id)?.number;
        if (number !== undefined) out.push({ id: s.id, order: s.order, text: `Posted as ${number}.`, tone: 'green' });
        else if (waiting?.id === s.id) out.push({ id: s.id, order: s.order, text: `Needs a second person: ${waiting.reasons.join('; ')}`, tone: 'amber' });
        else out.push({ id: s.id, order: s.order, text: 'Not posted, it goes in with the rest once the delivery is agreed.', tone: 'red' });
      }
    }
    setBusy(false);
    setDone(out);
  };

  if (done !== null) {
    return (
      <div className="max-w-3xl space-y-5">
        <PageHeader title="Delivery received" intro="What happened to the note of each order." actions={<Link href="/admin/vendors/receipts" className={buttonClass}>Received goods notes</Link>} />
        <ul className={`${cardClass} divide-y divide-line`} aria-label="Result for each order">
          {done.map((o) => (
            <li key={o.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm text-fg">
              <span><span className="font-semibold">Order {o.order}</span> · {o.text}</span>
              <span className="flex items-center gap-2"><Chip tone={o.tone}>{TONE_WORDS[o.tone]}</Chip><Link href={`/admin/vendors/receipts/${o.id}`} className={buttonClass}>Open the note</Link></span>
            </li>
          ))}
        </ul>
      </div>
    );
  }
  return (
    <div className="max-w-5xl space-y-6">
      <PageHeader title="One delivery, several orders" intro={`${first?.vendorName ?? 'The vendor'} delivered goods for ${String(views.length)} orders. Fill in what arrived for each; the delivery note number, date and place are written once.`} actions={<Link href="/admin/vendors/receipts/new" className={buttonClass}>Back to the orders</Link>} />
      <Message notice={notice} />
      {views.map((v, i) => (
        <RgnEditor key={v.po.id} view={v} group={{ header, setHeader, place, setPlace, showHeader: i === 0, handle: (h) => { handles.current[i] = h; } }} />
      ))}
      <section className={`${cardClass} flex flex-wrap gap-2`} aria-label="Actions">
        <button type="button" className={buttonClass} disabled={busy} onClick={() => void saveDrafts()}>Save the drafts</button>
        <button type="button" className={primaryClass} disabled={busy} onClick={() => void postAll()}>Post the delivery</button>
      </section>
    </div>
  );
}
