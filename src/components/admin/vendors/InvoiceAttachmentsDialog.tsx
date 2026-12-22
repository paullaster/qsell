'use client';

import { useEffect, useState } from 'react';
import { invoiceAttachmentsAction } from '@/server/domains/vendors/invoice-actions';
import { RouteModal } from '@/components/admin/RouteModal';
import { DataList, type Column } from '@/components/ui/data-list/DataList';
import { buttonClass } from '@/components/ui/screen-kit';
import { useWhen } from '@/components/business-time';

type Result = Awaited<ReturnType<typeof invoiceAttachmentsAction>>;
type Attachment = Extract<Result, { ok: true }>['data'][number];

const size = (bytes: number): string => (bytes >= 1_048_576 ? `${(bytes / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024)).toLocaleString('en-KE')} KB`);
const href = (id: string): string => `/api/admin/vendors/invoice-files/${id}`;

/** The files of a supplier invoice, in the shared list: what each is, who added it and when, and a way to view it or download it. */
export function InvoiceAttachmentsDialog({ invoiceId, title, onClose }: { invoiceId: string; title: string; onClose: () => void }) {
  const when = useWhen();
  const [rows, setRows] = useState<Attachment[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void invoiceAttachmentsAction(invoiceId).then((res) => {
      if (!live) return;
      if (res.ok) setRows(res.data);
      else setError(res.error);
    });
    return () => { live = false; };
  }, [invoiceId]);

  const columns: Column<Attachment>[] = [
    { id: 'name', header: 'File', card: 'title', cell: (r) => (
      <>
        <span className="block font-semibold text-fg-strong">{r.name}</span>
        <span className="block text-xs font-normal text-fg-muted">{r.kind}</span>
      </>
    ) },
    { id: 'added', header: 'Added', width: 'w-[26%]', card: 'detail', cell: (r) => (
      <>
        <span className="block">{r.addedBy}</span>
        <span className="block text-xs text-fg-muted">{when(r.addedAt)} · {size(r.size)}</span>
      </>
    ) },
    { id: 'open', header: 'Open', width: 'w-[24%]', align: 'right', card: 'end', cell: (r) => (
      <span className="relative z-10 flex flex-wrap justify-end gap-2">
        <a className={buttonClass} href={href(r.id)} target="_blank" rel="noreferrer" aria-label={`View ${r.name}`}>View</a>
        <a className={buttonClass} href={`${href(r.id)}?download=1`} download aria-label={`Download ${r.name}`}>Download</a>
      </span>
    ) },
  ];

  return (
    <RouteModal title={title} onClose={onClose} wide>
      <div className="space-y-3">
        {error === null ? null : <p role="alert" className="text-sm text-red-700">{error}</p>}
        <DataList label="Files of the invoice" rows={rows ?? []} rowKey={(r) => r.id} columns={columns} loading={rows === null && error === null} empty="No file was added to this invoice." />
        <div className="flex justify-end"><button type="button" className={buttonClass} onClick={onClose}>Close</button></div>
      </div>
    </RouteModal>
  );
}
