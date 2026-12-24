'use client';

import Link from 'next/link';
import { use, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { type rgnAction } from '@/server/domains/vendors/rgn-actions';
import type { RgnHeaderForm } from '@/lib/rgn';
import type { Choice } from '@/lib/payment-options';
import { LoadFailed, Message, PageHeader, buttonClass, cardClass, primaryClass, type Notice } from '@/components/ui/screen-kit';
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
function Worksheet({ views }: { views: View[] }) {
  const router = useRouter();
  const first = views[0];
  const [header, setHeader] = useState<RgnHeaderForm>(first?.form ?? { receivedDate: '', deliveryNoteNo: '', vehicle: '', notes: '' });
  const [place, setPlace] = useState<Choice | null>(first === undefined || first.form.locationId === '' || first.place === null ? null : { id: first.place.id, label: first.place.label, meta: { binMode: first.place.binMode } });
  const handles = useRef<(EditorHandle | null)[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);

  const saveAll = async (): Promise<{ id: string; order: string }[] | null> => {
    const saved: { id: string; order: string }[] = [];
    let root: string | null = null;
    for (const [i, h] of handles.current.entries()) {
      if (h === null) continue;
      const r = await h.save(root);
      if (r === null) return null;
      saved.push({ id: r.id, order: views[i]?.po.number ?? '' });
      root ??= r.id;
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
  return (
    <div className="w-full space-y-6">
      <PageHeader title="One delivery, several orders" intro={`${first?.vendorName ?? 'The vendor'} delivered goods for ${String(views.length)} orders. The delivery note number, date and place are written once, then a note is made for each order and you count each of them in turn.`} actions={<Link href="/admin/vendors/receipts/new" className={buttonClass}>Back to the orders</Link>} />
      <Message notice={notice} />
      {views.map((v, i) => (
        <RgnEditor key={v.po.id} view={v} group={{ header, setHeader, place, setPlace, showHeader: i === 0, handle: (h) => { handles.current[i] = h; } }} />
      ))}
      <section className={`${cardClass} flex flex-wrap gap-2`} aria-label="Actions">
        <button type="button" className={primaryClass} disabled={busy} onClick={() => void saveDrafts()}>Start counting the delivery</button>
      </section>
    </div>
  );
}
