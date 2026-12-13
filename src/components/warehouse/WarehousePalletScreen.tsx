'use client';

import Link from 'next/link';
import { useState } from 'react';
import { handlingUnitByCodeAction, moveHandlingUnitToCodeAction } from '@/server/domains/stock/handling-unit-actions';
import type { UnitView } from '@/server/domains/stock/handling-units';
import { Chip, Message, attempt, buttonClass, cardClass, primaryClass, type Notice } from '@/components/ui/screen-kit';
import { binCodeOf } from '@/lib/warehouse-outbox';
import { ScanField } from './ScanField';

/** Move a whole pallet: scan it, see what is on it, scan the bin it goes to. Needs a signal: a move is checked against the stock as it is now. */
export function WarehousePalletScreen() {
  const [typedUnit, setTypedUnit] = useState('');
  const [typedBin, setTypedBin] = useState('');
  const [unit, setUnit] = useState<UnitView | null>(null);
  const [target, setTarget] = useState('');
  const [notice, setNotice] = useState<Notice>(null);
  const [busy, setBusy] = useState(false);

  const find = async (text: string) => {
    setBusy(true);
    setNotice(null);
    const res = await attempt(handlingUnitByCodeAction(text));
    setBusy(false);
    if (!res.ok) {
      setUnit(null);
      setNotice({ kind: 'error', text: res.error });
      return;
    }
    setUnit(res.data);
    setTarget('');
    setTypedBin('');
    if (res.data.state !== 'active') setNotice({ kind: 'error', text: `${res.data.code} has been taken apart.` });
  };

  const move = async () => {
    if (unit === null) return;
    setBusy(true);
    setNotice(null);
    const res = await attempt(moveHandlingUnitToCodeAction(unit.id, target));
    setBusy(false);
    if (!res.ok) {
      setNotice({ kind: 'error', text: res.error });
      return;
    }
    setNotice({ kind: 'ok', text: `${res.data.code} is now in ${res.data.to}.` });
    setUnit(null);
    setTypedUnit('');
    setTarget('');
    setTypedBin('');
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-lg font-bold text-fg-strong">Move a pallet</h2>
        <Link href="/warehouse" className={buttonClass}>My lists</Link>
      </div>
      <Message notice={notice} />
      <section className={`${cardClass} space-y-3`} aria-label="Find the pallet">
        <ScanField label="Scan or type the pallet" value={typedUnit} onChange={setTypedUnit} onCode={(t) => void find(t)} action="Find it" />
      </section>
      {unit?.state !== 'active' ? null : (
        <section className={`${cardClass} space-y-3`} aria-label={`Pallet ${unit.code}`}>
          <div>
            <p className="font-mono text-xl font-bold text-fg-strong">{unit.code}</p>
            <p className="flex flex-wrap gap-1.5 text-sm text-fg-muted"><Chip tone="gray">{unit.kindWords}</Chip><Chip tone="gray">In {unit.binCode ?? ''}</Chip><Chip tone="gray">{unit.locationCode}</Chip></p>
          </div>
          {unit.lines.length === 0 ? <p className="text-sm text-fg-muted">Nothing is on it.</p> : (
            <ul className="divide-y divide-line rounded-xl border border-line" aria-label="On the pallet">
              {unit.lines.map((l) => (
                <li key={l.id} className="flex flex-wrap items-baseline justify-between gap-x-3 px-3 py-2 text-sm">
                  <span className="min-w-0 break-words font-semibold text-fg-strong">{l.productName}</span>
                  <span className="text-fg-muted">{l.lotCode === null ? '' : `batch ${l.lotCode} · `}{String(l.quantity)} {l.unit}</span>
                </li>
              ))}
            </ul>
          )}
          <ScanField label="Scan or type the bin it goes to" value={typedBin} onChange={setTypedBin} onCode={(t) => setTarget(t)} action="Use this bin" />
          {target === '' ? null : (
            <div className="space-y-2 rounded-xl border border-line bg-surface-sunken p-3">
              <p className="text-sm text-fg">Move <span className="font-mono font-bold">{unit.code}</span> from <span className="font-mono font-bold">{unit.binCode ?? ''}</span> to <span className="font-mono font-bold">{binCodeOf(target)}</span>?</p>
              <button type="button" className={`${primaryClass} min-h-12 w-full`} disabled={busy} onClick={() => void move()}>{busy ? 'Moving…' : 'Yes, move it'}</button>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
