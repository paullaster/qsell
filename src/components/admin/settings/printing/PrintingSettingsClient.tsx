'use client';

import { LiveRegion } from '@/components/feedback/LiveRegion';
import Link from 'next/link';
import { use, useId, useState } from 'react';
import { savePrintSettingsAction, type printSettingsScreenAction } from '@/server/domains/printing/actions';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { LoadFailed, Message, PageHeader, attempt, buttonClass, cardClass, fieldClass, primaryClass, type Notice } from '@/components/ui/screen-kit';
import {
  COPIES_LIMITS,
  PAPER_LIMITS,
  PAPER_PRESET_LABELS,
  PRINTER_TYPE_LABELS,
  PRINT_DOCUMENTS,
  PRINT_DOCUMENT_LABELS,
  REPRINT_RULE_LABELS,
  copyMark,
  paperSize,
  type PaperPreset,
  type PrintDocument,
  type PrintProfile,
  type PrintProfiles,
  type PrinterType,
  type ReprintRule,
} from '@/lib/print-profiles';

type Loaded = Awaited<ReturnType<typeof printSettingsScreenAction>>;

export function PrintingSettingsClient({ firstPromise }: { firstPromise: ReturnType<typeof printSettingsScreenAction> }) {
  const res: Loaded = use(firstPromise);
  return res.ok ? <Body initial={res.data} /> : <LoadFailed error={res.error} />;
}

const DOCUMENT_HINTS: Record<PrintDocument, string> = {
  invoice: 'The invoice that goes to the customer and is signed with KRA.',
  proforma: 'The advance invoice a customer pays against.',
  quotation: 'The price offer a customer reads before deciding.',
  cash_receipt: 'The slip a customer takes home from the till.',
  payment_receipt: 'The receipt for money received against invoices or on account.',
  credit_note: 'What a customer is credited for goods returned or a price put right.',
  return_note: 'The record that goes with returned goods.',
  stock_transfer: 'The note that travels with stock moved between two places.',
  delivery_note: 'Travels with the goods and is signed on delivery.',
};

function summary(profile: PrintProfile): string {
  const { widthMm, heightMm } = paperSize(profile.paper);
  const paper = profile.paper.preset === 'custom' ? `${String(widthMm)} × ${heightMm === null ? 'roll' : String(heightMm)} mm` : PAPER_PRESET_LABELS[profile.paper.preset];
  const copies = profile.copies === 1 ? '1 copy' : `${String(profile.copies)} copies`;
  return `${paper} · ${PRINTER_TYPE_LABELS[profile.printerType]} · ${copies}`;
}

function Body({ initial }: { initial: PrintProfiles }) {
  const [saved, setSaved] = useState(initial);
  const [draft, setDraft] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const changed = JSON.stringify(draft) !== JSON.stringify(saved);

  const change = (kind: PrintDocument, patch: Partial<PrintProfile>) => setDraft((all) => ({ ...all, [kind]: { ...all[kind], ...patch } }));
  const sameForAll = (kind: PrintDocument) =>
    setDraft((all) => Object.fromEntries(PRINT_DOCUMENTS.map((k) => [k, { ...all[k], printerType: all[kind].printerType, printerName: all[kind].printerName, paper: all[kind].paper }])) as PrintProfiles);

  const save = async () => {
    setBusy(true);
    setNotice(null);
    const r = await attempt(savePrintSettingsAction(draft));
    setBusy(false);
    if (!r.ok) {
      setNotice({ kind: 'error', text: r.error });
      return;
    }
    setSaved(r.data);
    setDraft(r.data);
    setNotice({ kind: 'ok', text: 'Saved. The next printout follows these settings.' });
  };

  return (
    <div className="w-full space-y-5">
      <PageHeader
        title="Printing"
        intro="Set the printer, paper and copies for each document. The first printout of a document is always the original; every later one is marked as a copy with its number."
        actions={
          <>
            <Link href="/admin/settings/printing/history" className={buttonClass}>Who printed what</Link>
            <button type="button" className={primaryClass} disabled={busy || !changed} onClick={() => void save()}>
              {busy ? 'Saving…' : 'Save changes'}
            </button>
          </>
        }
      />
      <div aria-live="polite">
        <Message notice={notice} />
      </div>
      {PRINT_DOCUMENTS.map((kind) => (
        <DocumentCard key={kind} kind={kind} profile={draft[kind]} onChange={(patch) => change(kind, patch)} onSameForAll={() => sameForAll(kind)} />
      ))}
      <div className="flex flex-wrap items-center gap-3 pb-4">
        <button type="button" className={primaryClass} disabled={busy || !changed} onClick={() => void save()}>
          {busy ? 'Saving…' : 'Save changes'}
        </button>
        {changed ? (
          <button type="button" className={buttonClass} disabled={busy} onClick={() => setDraft(saved)}>
            Discard changes
          </button>
        ) : null}
      </div>
    </div>
  );
}

function DocumentCard({ kind, profile, onChange, onSameForAll }: { kind: PrintDocument; profile: PrintProfile; onChange: (patch: Partial<PrintProfile>) => void; onSameForAll: () => void }) {
  const id = useId();
  const custom = profile.paper.preset === 'custom';
  const setPreset = (preset: PaperPreset) => {
    const base = paperSize(profile.paper);
    onChange({ paper: preset === 'custom' ? { preset, widthMm: base.widthMm, heightMm: base.heightMm } : { preset, ...paperSize({ preset, widthMm: 0, heightMm: null }) } });
  };
  const exampleCopy = copyMark(2, profile.copyWord);
  return (
    <section aria-labelledby={`${id}-h`} className={`${cardClass} space-y-4`} data-testid={`print-${kind}`}>
      <div>
        <h2 id={`${id}-h`} className="text-base font-bold text-fg-strong">
          {PRINT_DOCUMENT_LABELS[kind]}
        </h2>
        <p className="text-sm text-fg-muted">{DOCUMENT_HINTS[kind]}</p>
        <p className="mt-1 text-xs font-semibold text-fg">{summary(profile)}</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <ChoicePicker
          label="Printer type"
          source="print-printer-types"
          choice={{ id: profile.printerType, label: PRINTER_TYPE_LABELS[profile.printerType] }}
          onChoice={(c) => c !== null && onChange({ printerType: c.id as PrinterType })}
          clearable={false}
        />
        <div>
          <label htmlFor={`${id}-name`} className="mb-1 block text-xs font-semibold text-fg">
            Printer name
          </label>
          <input id={`${id}-name`} className={fieldClass} value={profile.printerName} maxLength={60} placeholder="For example Front till or Gate ETR" onChange={(e) => onChange({ printerName: e.target.value })} />
        </div>
        <ChoicePicker
          label="Paper"
          source="print-paper-presets"
          choice={{ id: profile.paper.preset, label: PAPER_PRESET_LABELS[profile.paper.preset] }}
          onChoice={(c) => c !== null && setPreset(c.id as PaperPreset)}
          clearable={false}
        />
        <ChoicePicker
          label="Who may print it again"
          source="print-reprint-rules"
          choice={{ id: profile.reprint, label: REPRINT_RULE_LABELS[profile.reprint] }}
          onChoice={(c) => c !== null && onChange({ reprint: c.id as ReprintRule })}
          clearable={false}
        />
        {custom ? (
          <>
            <NumberField id={`${id}-w`} label="Paper width (mm)" value={profile.paper.widthMm} min={PAPER_LIMITS.minWidthMm} max={PAPER_LIMITS.maxWidthMm} onNumber={(n) => onChange({ paper: { ...profile.paper, widthMm: n } })} />
            <div>
              <NumberField
                id={`${id}-h`}
                label="Paper height (mm)"
                value={profile.paper.heightMm ?? 0}
                min={PAPER_LIMITS.minHeightMm}
                max={PAPER_LIMITS.maxHeightMm}
                disabled={profile.paper.heightMm === null}
                onNumber={(n) => onChange({ paper: { ...profile.paper, heightMm: n } })}
              />
              <label className="mt-2 flex min-h-10 items-center gap-2 text-sm text-fg">
                <input
                  type="checkbox"
                  className="size-5"
                  checked={profile.paper.heightMm === null}
                  onChange={(e) => onChange({ paper: { ...profile.paper, heightMm: e.target.checked ? null : 200 } })}
                />
                A roll: cut to the length of what is printed
              </label>
            </div>
          </>
        ) : null}
        <NumberField
          id={`${id}-copies`}
          label="Copies when it is first printed"
          hint={profile.copies > 1 ? `The first is the original, then ${exampleCopy}${profile.copies > 2 ? ` to ${copyMark(profile.copies, profile.copyWord)}` : ''}.` : 'Only the original.'}
          value={profile.copies}
          min={COPIES_LIMITS.min}
          max={profile.maxCopiesAtOnce}
          onNumber={(n) => onChange({ copies: n })}
        />
        <NumberField
          id={`${id}-max`}
          label="Most copies at one time"
          value={profile.maxCopiesAtOnce}
          min={COPIES_LIMITS.min}
          max={COPIES_LIMITS.max}
          onNumber={(n) => onChange({ maxCopiesAtOnce: n, copies: Math.min(profile.copies, n) })}
        />
        <div>
          <label htmlFor={`${id}-word`} className="mb-1 block text-xs font-semibold text-fg">
            Word that marks a copy
          </label>
          <input id={`${id}-word`} className={fieldClass} value={profile.copyWord} maxLength={16} onChange={(e) => onChange({ copyWord: e.target.value.toUpperCase() })} />
          <p className="mt-1 text-[11px] text-fg-muted">Prints as “{exampleCopy}”.</p>
        </div>
      </div>
      {kind === 'cash_receipt' ? (
        <label className="flex min-h-10 items-center gap-2 text-sm text-fg">
          <input type="checkbox" className="size-5" checked={profile.printAfterSale} onChange={(e) => onChange({ printAfterSale: e.target.checked })} />
          Print the receipt as soon as a sale is complete
        </label>
      ) : null}
      <button type="button" className={buttonClass} onClick={onSameForAll}>
        Use this printer and paper for every document
      </button>
    </section>
  );
}

/** A whole-number box that lets the person clear it and type again; the value is passed on only when it is a valid number in range. */
function NumberField({ id, label, hint, value, min, max, disabled = false, onNumber }: { id: string; label: string; hint?: string; value: number; min: number; max: number; disabled?: boolean; onNumber: (n: number) => void }) {
  const [text, setText] = useState(String(value));
  const [shown, setShown] = useState(value);
  if (value !== shown) {
    setShown(value);
    setText(String(value));
  }
  const n = Number(text);
  const bad = text !== '' && (!Number.isInteger(n) || n < min || n > max);
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-xs font-semibold text-fg">
        {label}
      </label>
      <input
        id={id}
        className={fieldClass}
        inputMode="numeric"
        value={text}
        disabled={disabled}
        aria-invalid={bad}
        aria-describedby={`${id}-note`}
        onChange={(e) => {
          const next = e.target.value.replace(/\D/g, '').slice(0, 4);
          setText(next);
          const parsed = Number(next);
          if (next !== '' && parsed >= min && parsed <= max) {
            setShown(parsed);
            onNumber(parsed);
          }
        }}
      />
      {bad ? (
        <LiveRegion as="p" kind="alert" id={`${id}-note`} className="mt-1 text-[11px] text-red-700">
          Enter a number from {String(min)} to {String(max)}.
        </LiveRegion>
      ) : (
        <p id={`${id}-note`} className="mt-1 text-[11px] text-fg-muted">
          {hint ?? ''}
        </p>
      )}
    </div>
  );
}
