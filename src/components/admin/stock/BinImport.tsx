'use client';

import { LiveRegion } from '@/components/feedback/LiveRegion';
import { useId, useState } from 'react';
import { importBinsAction, previewBinImportAction } from '@/server/domains/stock/bin-actions';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import {
  Field,
  Message,
  attempt,
  buttonClass,
  fieldClass,
  primaryClass,
  type Notice,
} from '@/components/ui/screen-kit';
import { BIN_IMPORT_HEADERS, MAX_BIN_IMPORT_BYTES, buildBinTemplateCsv } from '@/lib/bins-import';
import type { Choice } from '@/lib/payment-options';

type Preview =
  | { ok: true; bins: number; containers: number; already: number; sample: string[] }
  | { ok: false; problems: { line: number; message: string }[]; problemCount: number };

/** Makes bins from a file: one bin per line, with its code and, if wanted, its type, storage class, ranking and limits. */
export function BinImport({
  locationId,
  onImported,
  onClose,
}: {
  locationId: string;
  onImported: (words: string) => void;
  onClose: () => void;
}) {
  const uid = useId();
  const [text, setText] = useState<string | null>(null);
  const [fileName, setFileName] = useState('');
  const [type, setType] = useState<Choice | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);

  const template = () => {
    const url = URL.createObjectURL(
      new Blob([buildBinTemplateCsv()], { type: 'text/csv;charset=utf-8' }),
    );
    const link = document.createElement('a');
    link.href = url;
    link.download = 'bins-template.csv';
    link.click();
    URL.revokeObjectURL(url);
  };

  const choose = async (file: File | undefined) => {
    setPreview(null);
    setNotice(null);
    if (file === undefined) return;
    if (file.size > MAX_BIN_IMPORT_BYTES) {
      setText(null);
      setNotice({
        kind: 'error',
        text: 'That file is too large. Split it and import the parts one at a time.',
      });
      return;
    }
    setFileName(file.name);
    const content = await file.text();
    setText(content);
    setBusy(true);
    const res = await attempt(previewBinImportAction(locationId, content));
    setBusy(false);
    if (res.ok && 'data' in res) setPreview(res.data);
    else setNotice({ kind: 'error', text: 'error' in res ? res.error : 'Something went wrong.' });
  };

  const run = async () => {
    setBusy(true);
    setNotice(null);
    const res = await attempt(importBinsAction(locationId, { text, binTypeId: type?.id }));
    setBusy(false);
    if (res.ok && 'data' in res) {
      const r = res.data;
      onImported(
        r.made === 0
          ? 'Every bin in the file was already there.'
          : `${String(r.made)} bin${r.made === 1 ? '' : 's'} made${r.alreadyThere > 0 ? `, ${String(r.alreadyThere)} already there` : ''}.`,
      );
    } else setNotice({ kind: 'error', text: 'error' in res ? res.error : 'Something went wrong.' });
  };

  return (
    <div className="space-y-4">
      <Message notice={notice} />
      <p className="text-xs text-fg-muted">
        One bin on each line. The code is the parts of the place joined by this location&apos;s
        separator; the places above it are made for you. Columns: {BIN_IMPORT_HEADERS.join(', ')}.
        Only code is needed.
      </p>
      <div className="flex flex-wrap items-end gap-3">
        <button type="button" className={buttonClass} onClick={template}>
          Download the empty file
        </button>
        <Field id={`${uid}-file`} label="File to import">
          <input
            id={`${uid}-file`}
            type="file"
            accept=".csv,text/csv"
            className={fieldClass}
            onChange={(e) => void choose(e.target.files?.[0])}
          />
        </Field>
      </div>
      <div className="max-w-sm">
        <ChoicePicker
          label="Bin type for lines that have none"
          source="stock-bin-types"
          choice={type}
          onChoice={setType}
          placeholder="Choose a bin type"
          required
        />
      </div>

      {preview?.ok === true ? (
        <LiveRegion as="div" className="rounded-xl border border-line bg-surface-sunken p-3 text-sm" kind="status">
          <p className="font-semibold text-fg-strong">
            {fileName}: {String(preview.bins)} bin{preview.bins === 1 ? '' : 's'}
            {preview.containers > 0
              ? `, ${String(preview.containers)} new container${preview.containers === 1 ? '' : 's'}`
              : ''}
            {preview.already > 0
              ? `, ${String(preview.already)} already there and left as they are`
              : ''}
          </p>
          <p className="mt-1 font-mono text-xs break-words text-fg-muted">
            {preview.sample.join('   ')}
            {preview.bins > preview.sample.length ? '   …' : ''}
          </p>
        </LiveRegion>
      ) : null}
      {preview?.ok === false ? (
        <LiveRegion as="div"
          kind="alert"
          className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-800"
        >
          <p className="font-semibold">
            {fileName} has {String(preview.problemCount)} problem
            {preview.problemCount === 1 ? '' : 's'}. Nothing was made.
          </p>
          <ul className="mt-1 space-y-0.5">
            {preview.problems.map((p) => (
              <li key={`${String(p.line)}-${p.message}`}>
                Line {String(p.line)}: {p.message}
              </li>
            ))}
          </ul>
          {preview.problemCount > preview.problems.length ? (
            <p className="mt-1">
              And {String(preview.problemCount - preview.problems.length)} more.
            </p>
          ) : null}
        </LiveRegion>
      ) : null}

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={primaryClass}
          disabled={busy || preview === null || !preview.ok || type === null}
          onClick={() => void run()}
        >
          {busy ? 'Working…' : 'Make these bins'}
        </button>
        <button type="button" className={buttonClass} onClick={onClose} disabled={busy}>
          Close
        </button>
      </div>
    </div>
  );
}
