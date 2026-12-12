'use client';

import { use, useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { downloadPdfBase64 } from '@/lib/downloadPdf';
import { primaryClass } from '@/components/ui/screen-kit';
import type { CatalogueProduct } from '@/lib/catalogue-entry';
import { getQuoteFormAction, startNewQuoteAction } from '@/server/domains/quotes/form-actions';
import { getSalesQuoteAction, getSalesQuoteEditorDataAction } from '@/server/domains/quotes/actions';
import { createProformaAction, proformaEmailAction, proformaPdfAction, withdrawProformaAction } from '@/server/domains/quotes/proforma-actions';
import type { QuoteInput, SalesQuote } from '@/server/domains/quotes/service';
import type { ProformaView } from '@/server/domains/quotes/proforma-service';
import { QuoteEditor } from '@/components/admin/quotes/QuoteEditor';
import { ConvertQuoteDialog } from '@/components/admin/quotes/ConvertQuoteDialog';
import { ProformaList } from './ProformaList';
import { ProformaDetails } from './ProformaDetails';

async function catalogue(): Promise<EditorData> {
  const data = await getSalesQuoteEditorDataAction();
  return { products: data.products };
}

interface Editing {
  form: QuoteInput;
  replaces: ProformaView | null;
}
interface EditorData {
  products: CatalogueProduct[];
}
interface Capabilities {
  canCreate: boolean;
  canUpdate: boolean;
  canApprove: boolean;
  canDelete: boolean;
  canEditProducts: boolean;
}

/**
 * The Proforma invoices module's working screen: the list, and from it a new proforma invoice, one opened, its revision and what it
 * becomes. A proforma is written in the same editor as a quotation, priced and checked by the same rules on the server, but it is its
 * own document: its own number series, its own list, and it can become any sale.
 */
export function ProformaWorkspace({ capabilitiesPromise, startWithNew }: { capabilitiesPromise: Promise<Capabilities>; startWithNew: boolean }) {
  const caps = use(capabilitiesPromise);
  const [editorData, setEditorData] = useState<EditorData | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [opened, setOpened] = useState<{ row: ProformaView; quote: SalesQuote | null } | null>(null);
  const [converting, setConverting] = useState<ProformaView | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [changed, setChanged] = useState(0);

  const loadEditorData = async (): Promise<EditorData> => {
    if (editorData !== null) return editorData;
    const next = await catalogue();
    setEditorData(next);
    return next;
  };

  const startNew = async () => {
    setError(null);
    setNotice(null);
    try {
      const [form] = await Promise.all([startNewQuoteAction(), loadEditorData()]);
      if (!form.ok) throw new Error(form.error);
      setEditing({ form: form.data, replaces: null });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The proforma invoice could not be started.');
    }
  };

  // The "New proforma invoice" menu item opens this same screen with the editor already open.
  useEffect(() => {
    if (!startWithNew) return;
    let live = true;
    void Promise.all([startNewQuoteAction(), catalogue()]).then(
      ([form, data]) => {
        if (!live) return;
        if (!form.ok) {
          setError(form.error);
          return;
        }
        setEditorData(data);
        setEditing({ form: form.data, replaces: null });
      },
      () => {
        if (live) setError('The proforma invoice could not be started.');
      },
    );
    return () => {
      live = false;
    };
  }, [startWithNew]);

  const revise = async (row: ProformaView) => {
    setBusy(true);
    setError(null);
    try {
      const [form] = await Promise.all([getQuoteFormAction(row.quoteId), loadEditorData()]);
      if (!form.ok) throw new Error(form.error);
      setOpened(null);
      setEditing({ form: form.data.form, replaces: row });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The revision could not be started.');
    } finally {
      setBusy(false);
    }
  };

  const open = (row: ProformaView) => {
    setError(null);
    setOpened({ row, quote: null });
    void getSalesQuoteAction(row.quoteId).then((quote) => setOpened((now) => (now?.row.id === row.id ? { row, quote } : now)));
  };

  const act = async (work: () => Promise<string>) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      setNotice(await work());
      setChanged((n) => n + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That could not be done just now.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-5xl space-y-5 p-4 sm:p-6">
      <header className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-line bg-surface-raised p-5">
        <div className="min-w-0">
          <h1 className="text-xl font-bold text-fg-strong">Proforma invoices</h1>
          <p className="mt-1 max-w-2xl text-sm text-fg-muted">A request for payment the customer can pay against before the sale is made. It can become a cash sale, a credit sale, a sales order or a sales invoice, and is closed to printing once it has.</p>
        </div>
        {caps.canCreate ? <button type="button" className={primaryClass} onClick={() => void startNew()}><Plus className="mr-2 inline h-4 w-4" aria-hidden />New proforma invoice</button> : null}
      </header>
      {error === null && notice === null ? null : (
        <p role={error === null ? 'status' : 'alert'} className={`rounded-lg border px-4 py-3 text-sm ${error === null ? 'border-emerald-500/30 bg-emerald-500/10 text-fg' : 'border-red-300 bg-red-50 text-red-800'}`}>{error ?? notice}</p>
      )}
      <ProformaList onOpen={open} changed={changed} />

      {editing === null || editorData === null ? null : (
        <QuoteEditor
          kind="proforma"
          products={editorData.products}
          initial={editing.form}
          canEditProducts={caps.canEditProducts}
          onProductRefreshed={(fresh) => setEditorData((d) => (d === null ? d : { products: d.products.map((p) => (p.id === fresh.id ? fresh : p)) }))}
          onClose={() => setEditing(null)}
          onSave={async (input) => {
            const made = await createProformaAction(input, editing.replaces?.quoteId);
            if (!made.ok) throw new Error(made.error);
            setEditing(null);
            setNotice(`Proforma invoice ${made.data.proformaNumber} is ready${editing.replaces === null ? '' : `, and ${editing.replaces.proformaNumber} was withdrawn`}.`);
            setChanged((n) => n + 1);
          }}
        />
      )}

      {opened === null ? null : (
        <ProformaDetails
          row={opened.row}
          quote={opened.quote}
          canUpdate={caps.canUpdate}
          canConvert={caps.canApprove}
          canDelete={caps.canDelete}
          canCreate={caps.canCreate}
          busy={busy}
          error={error}
          onClose={() => setOpened(null)}
          onDownload={() =>
            void act(async () => {
              const r = await proformaPdfAction(opened.row.quoteId);
              if (!r.ok) throw new Error(r.error);
              downloadPdfBase64(r.data.pdfBase64, r.data.filename);
              return `Proforma invoice ${r.data.proformaNumber} downloaded.`;
            })
          }
          onEmail={() =>
            void act(async () => {
              const r = await proformaEmailAction(opened.row.quoteId);
              if (!r.ok) throw new Error(r.error);
              return `Proforma invoice ${r.data.proformaNumber} emailed to ${r.data.sentTo}.`;
            })
          }
          onConvert={() => setConverting(opened.row)}
          onRevise={() => void revise(opened.row)}
          onWithdraw={() =>
            void act(async () => {
              const r = await withdrawProformaAction(opened.row.quoteId);
              if (!r.ok) throw new Error(r.error);
              setOpened(null);
              return `Proforma invoice ${opened.row.proformaNumber} withdrawn.`;
            })
          }
        />
      )}

      {converting === null ? null : (
        <ConvertQuoteDialog
          quoteId={converting.quoteId}
          quoteNumber={converting.proformaNumber}
          onClose={() => {
            setConverting(null);
            setOpened(null);
          }}
          onDone={() => {
            // The dialog stays open on its own "created" screen; the list behind it reads again.
            setNotice(`Proforma invoice ${converting.proformaNumber} was converted.`);
            setChanged((n) => n + 1);
          }}
        />
      )}
    </div>
  );
}

