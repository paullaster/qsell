'use client';

import { useState } from 'react';
import { lastBinCheckAction, runBinCheckAction } from '@/server/domains/stock/bin-actions';
import { useServerRead } from '@/components/ui/useServerRead';
import { Chip, LoadFailed, Message, attempt, cardClass, primaryClass, type Notice } from '@/components/ui/screen-kit';
import { useWhen } from '@/components/business-time';

const CODE_WORDS: Record<string, string> = {
  I1: 'Bins and location disagree',
  I2: 'A bin and its record of moves disagree',
  I3: 'Not-for-sale figure is wrong',
  I4: 'Stock held for picking is wrong',
  I6: 'Stock in a container or a retired bin',
  expired_for_sale: 'Expired stock still for sale',
  list_stuck: 'A list has been open too long',
  duplicate_code: 'Codes that differ only by capitals',
};

/**
 * Proves the bin ledgers agree with the location ledgers and with each other, and shows what is wrong in words. It runs every
 * night; this runs it now. Nothing is changed by it: a correction is a document with a reason.
 */
export function BinChecksPanel({ may }: { may: boolean }) {
  const when = useWhen();
  const { value, reload } = useServerRead(() => lastBinCheckAction(), 'last');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);

  const run = async () => {
    setBusy(true);
    setNotice(null);
    const res = await attempt(runBinCheckAction());
    setBusy(false);
    if (!res.ok) setNotice({ kind: 'error', text: res.error });
    else {
      setNotice({ kind: res.data.check.ok ? 'ok' : 'error', text: res.data.check.ok ? 'The bins agree with the locations and with each other.' : `${String(res.data.check.findings.length)} thing${res.data.check.findings.length === 1 ? '' : 's'} to look at.` });
      reload();
    }
  };

  const check = value?.ok === true ? value.data.check : null;
  let body: React.ReactNode;
  if (value === null) body = <p className="text-sm text-fg-muted" aria-busy="true">Loading…</p>;
  else if (!value.ok) body = <LoadFailed error={value.error} />;
  else if (check === null) body = <p className="rounded-xl border border-dashed border-line p-6 text-center text-sm text-fg-muted">The bins have not been checked yet.</p>;
  else body = (
        <section className={`${cardClass} space-y-3`} aria-label="Last check">
          <p className="flex flex-wrap items-center gap-2 text-sm text-fg">
            <Chip tone={check.ok ? 'green' : 'amber'}>{check.ok ? 'All agree' : `${String(check.findings.length)} to look at`}</Chip>
            <span className="text-fg-muted">Last checked {when(check.at)}{check.trigger === 'nightly' ? ', overnight' : ''}</span>
          </p>
          {check.findings.length === 0 ? null : (
            <ul className="divide-y divide-line" aria-label="Findings">
              {check.findings.map((f, i) => (
                <li key={`${f.code}-${String(i)}`} className="space-y-0.5 py-2 text-sm">
                  <p className="font-semibold text-fg-strong">{CODE_WORDS[f.code] ?? f.code}</p>
                  <p className="text-fg">{f.text}</p>
                </li>
              ))}
            </ul>
          )}
        </section>
  );
  return (
    <div className="space-y-4">
      <Message notice={notice} />
      <p className="text-sm text-fg-muted">
        Every night the bins are added up and compared with what each location holds, and with the record of every move. Anything that does not agree is listed here.
      </p>
      {may ? (
        <div>
          <button type="button" className={primaryClass} disabled={busy} onClick={() => void run()}>
            {busy ? 'Checking…' : 'Check now'}
          </button>
        </div>
      ) : null}
      {body}
    </div>
  );
}
