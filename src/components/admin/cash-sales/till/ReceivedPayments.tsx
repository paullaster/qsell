'use client';

import { Tell } from '@/components/feedback/Tell';
import { useEffect, useRef, useState } from 'react';
import { Loader2, Search } from 'lucide-react';
import { useWhen } from '@/components/business-time';
import { CODE_WAIT_SECONDS, cleanMpesaCode, MPESA_CODE, type CodeCheck, type ReceivedView } from '@/lib/till-mpesa';
import { useMoney } from '@/components/company-currency';
import { orElse } from '@/lib/values';

/** Looking up M-Pesa payments made straight to the till: what has come in for the amount, and a way to check a code from the customer's message. */
export interface ReceivedKit {
  received: (input: { methodId: string; amount: number }) => Promise<{ ok: true; data: ReceivedView[] } | { ok: false; error: string }>;
  check: (input: { methodId: string; amount: number; code: string }) => Promise<{ ok: true; data: CodeCheck } | { ok: false; error: string }>;
}

export interface PickedPayment {
  paymentId: string;
  amount: number;
  name: string | null;
  at: string;
}

const LOOK_MS = 5000;
const CHECK_MS = 3000;

/** The payments received for this amount, to pick from, and a box for the code. Nothing here is believed: the server checks the choice again when the sale is completed. */
export function ReceivedPayments({ methodId, amount, taken, kit, onPick, onUnverified, orMore }: { methodId: string; amount: number; /** Money received against what a customer owes: a payment of more than the amount also stands for it. */ orMore?: boolean; taken: string[]; kit: ReceivedKit; onPick: (p: PickedPayment) => void; /** Given when this person may close the sale on a code that could not be confirmed. */ onUnverified?: (code: string) => void }) {
  const kes = useMoney();
  const when = useWhen();
  const [found, setFound] = useState<{ key: string; list: ReceivedView[] } | null>(null);
  const key = `${methodId}:${String(amount)}`;
  const list = found?.key === key ? found.list : null;
  const [code, setCode] = useState('');
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [offer, setOffer] = useState(false);
  // The kit is made again on every render of the till; the lookups below read the latest one without starting over.
  const live = useRef({ onPick, kit, onUnverified });
  useEffect(() => { live.current = { onPick, kit, onUnverified }; });
  const stop = useRef<(() => void) | null>(null);

  useEffect(() => {
    let stopped = false;
    const look = async () => {
      const r = await live.current.kit.received({ methodId, amount });
      if (!stopped) setFound({ key, list: r.ok ? r.data : [] });
    };
    void look();
    const timer = setInterval(() => void look(), LOOK_MS);
    return () => { stopped = true; clearInterval(timer); };
  }, [methodId, amount, key]);

  useEffect(() => () => stop.current?.(), []);

  const ask = async () => {
    stop.current?.();
    setAsking(true);
    setNote(null);
    setOffer(false);
    let tries = 0;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    stop.current = () => { cancelled = true; if (timer !== undefined) clearTimeout(timer); };
    const finish = (message: string | null, canClose = false) => { setAsking(false); setNote(message); setOffer(canClose && live.current.onUnverified !== undefined); };
    const once = async () => {
      const r = await live.current.kit.check({ methodId, amount, code });
      if (cancelled) return;
      if (!r.ok) { finish(r.error); return; }
      if (r.data.state === 'ready') { setAsking(false); setCode(''); live.current.onPick({ paymentId: r.data.paymentId, amount: r.data.amount, name: r.data.name, at: r.data.at }); return; }
      if (r.data.state === 'refused') { finish(r.data.message, r.data.unverifiedOk === true); return; }
      tries += 1;
      if (tries * CHECK_MS > CODE_WAIT_SECONDS * 1000) { finish('Safaricom has not answered yet. Try again in a minute.', true); return; }
      timer = setTimeout(() => void once(), CHECK_MS);
    };
    await once();
  };

  const shown = (list ?? []).filter((p) => !taken.includes(p.paymentId));
  const codeReady = MPESA_CODE.test(cleanMpesaCode(code));
  return (
    <div className="space-y-3 rounded-xl border border-line p-3" data-testid="received-box">
      <div>
        <p className="text-sm font-semibold text-fg-strong">Payments received for {kes(amount)}{orMore === true ? ' or more' : ''}</p>
        {list === null ? <p className="mt-1 flex items-center gap-2 text-sm text-fg-muted"><Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />Looking…</p> : null}
        {list !== null && shown.length === 0 ? <p className="mt-1 text-sm text-fg-muted" data-testid="received-none">Nothing has come in for this amount{orMore === true ? ' or more' : ''} yet.</p> : null}
        {shown.length === 0 ? null : (
          <ul className="mt-2 space-y-2" data-testid="received-list">
            {shown.map((p) => (
              <li key={p.paymentId}>
                <button type="button" className="flex min-h-12 w-full cursor-pointer items-center justify-between gap-3 rounded-xl border border-line bg-surface px-3 text-left hover:bg-hover" onClick={() => onPick({ paymentId: p.paymentId, amount: p.amount, name: p.name, at: p.at })} data-testid="received-item">
                  <span className="min-w-0"><span className="block truncate font-semibold text-fg-strong">{orElse(p.name, 'M-Pesa payment')}</span><span className="block text-xs text-fg-muted">{when(p.at)}</span></span>
                  <span className="font-mono font-bold">{kes(p.amount)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div>
        <label className="block text-xs font-medium text-fg-muted" htmlFor="mpesa-code">Not here? Ask the customer for the code in their M-Pesa message
          <input id="mpesa-code" className="mt-1 min-h-11 w-full rounded-lg border border-line bg-surface px-3 text-base font-semibold text-fg-strong uppercase focus:border-indigo-500 focus:outline-none" value={code} maxLength={30} autoComplete="off" autoCapitalize="characters" onChange={(e) => { setCode(e.target.value); setNote(null); }} data-testid="mpesa-code" />
        </label>
        <button type="button" className="mt-2 inline-flex min-h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-indigo-600 bg-indigo-600/10 px-4 text-base font-bold text-indigo-700 hover:bg-indigo-600/20 disabled:cursor-not-allowed disabled:opacity-50" disabled={!codeReady || asking} onClick={() => void ask()} data-testid="mpesa-check">
          {asking ? <Loader2 className="size-5 animate-spin motion-reduce:animate-none" aria-hidden /> : <Search className="size-5" aria-hidden />}{asking ? 'Checking with Safaricom…' : 'Check the code'}
        </button>
        {note === null ? null : <Tell kind="error" title={note} testId="mpesa-note" />}
        {offer && onUnverified !== undefined ? (
          <div className="mt-2 space-y-2 rounded-lg bg-amber-500/10 p-3 text-sm text-amber-800 dark:text-amber-200">
            <p>You can close the sale on this code without confirming it. The shift cannot close until the till&apos;s bank statement settles it, and if it cannot be verified, {kes(amount)} is charged to you.</p>
            <button type="button" className="inline-flex min-h-11 w-full cursor-pointer items-center justify-center rounded-xl border border-amber-600 px-4 font-bold hover:bg-amber-500/20" onClick={() => { onUnverified(cleanMpesaCode(code)); setCode(''); setNote(null); setOffer(false); }} data-testid="mpesa-unverified">Close on this code, unconfirmed</button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
