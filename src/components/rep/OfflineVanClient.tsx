'use client';

import { LiveRegion } from '@/components/feedback/LiveRegion';
import { Tell } from '@/components/feedback/Tell';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { Chip, buttonClass, cardClass, primaryClass } from '@/components/ui/screen-kit';
import { currentPosition } from '@/lib/browser-position';
import { callLink, directionsLink, whatsappLink } from '@/lib/van-sales/contact';
import type { DocBody } from '@/lib/van-sales/offline';
import { arriveProblem, creditLeft, deviceRefOf, didSomething, finishProblem, localVisits, owedNow, pendingOf, returnLeft, slipWords, stockLeft, type LocalStatus, type OutboxEntry } from '@/lib/offline-van/outbox';
import { signInBrowser } from '@/lib/offline-van/sign';
import { deviceId, getPack, nextCounter, outboxFor, outboxPut, type KeptPack } from '@/lib/offline-van/store';
import { sendWaiting } from '@/lib/offline-van/sync';
import { OfflineCollectForm, OfflineReturnForm } from './OfflineMoneyForms';
import { OfflineOrderForm, OfflineSellForm } from './OfflineVisitForms';

const inputClass = 'min-h-11 w-full rounded-lg border border-line bg-surface px-3 text-sm';
const STATUS_WORDS: Record<LocalStatus, string> = { planned: 'To visit', arrived: 'At the customer', done: 'Done', skipped: 'Skipped', closed_shop: 'Shop closed' };
const TONE: Record<LocalStatus, 'sky' | 'green' | 'gray'> = { planned: 'sky', arrived: 'green', done: 'gray', skipped: 'gray', closed_shop: 'gray' };

const subscribeOnline = (notify: () => void): (() => void) => {
  window.addEventListener('online', notify);
  window.addEventListener('offline', notify);
  return () => {
    window.removeEventListener('online', notify);
    window.removeEventListener('offline', notify);
  };
};
const useOnline = (): boolean => useSyncExternalStore(subscribeOnline, () => navigator.onLine, () => true);

type Open = { visitId: string; mode: 'sell' | 'order' | 'collect' | 'return' | 'skip' | 'finish' } | null;

/**
 * The rep's day with no signal: the pack and everything written since are on the phone, so the visits, sales and orders carry on, each written down with its
 * own reference and signed, and sent in order when the signal is back. It reads only the phone's own memory.
 */
export function OfflineVanClient() {
  const dayId = useSearchParams().get('day') ?? '';
  const online = useOnline();
  const [kept, setKept] = useState<KeptPack | null | undefined>(undefined);
  const [entries, setEntries] = useState<OutboxEntry[]>([]);
  const [open, setOpen] = useState<Open>(null);
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [slip, setSlip] = useState<string | null>(null);
  const [sentLines, setSentLines] = useState<string[]>([]);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    const alive = { current: true };
    void (async () => {
      try {
        const [pack, rows] = await Promise.all([getPack(dayId), outboxFor(dayId)]);
        if (alive.current) {
          setKept(pack ?? null);
          setEntries(rows);
        }
      } catch {
        if (alive.current) setKept(null);
      }
    })();
    return () => {
      alive.current = false;
    };
  }, [dayId]);

  const send = useCallback(async () => {
    setSending(true);
    const report = await sendWaiting(dayId);
    setEntries(await outboxFor(dayId));
    if (report.lines.length > 0) setSentLines((all) => [...all, ...report.lines]);
    setSending(false);
  }, [dayId]);

  const waiting = pendingOf(entries).length;
  // When the signal comes back, what was written is sent without being asked.
  useEffect(() => {
    const back = () => void send();
    window.addEventListener('online', back);
    return () => window.removeEventListener('online', back);
  }, [send]);

  if (kept === undefined) return <LiveRegion as="p" kind="status" className="rounded-xl border border-line bg-surface-raised p-6 text-center text-sm text-fg-muted">Opening the day from the phone…</LiveRegion>;
  if (kept === null) {
    return (
      <section className={cardClass} data-testid="van-not-ready" aria-label="Not ready">
        <h1 className="text-lg font-bold text-fg-strong">This day is not on the phone yet</h1>
        <p className="mt-1 text-sm text-fg-muted">Open the day in the rep app while you have signal and press Get ready for no signal.</p>
        <Link href="/rep" className="mt-3 inline-flex min-h-11 items-center text-indigo-600 underline">My days</Link>
      </section>
    );
  }

  const pack = kept.pack;
  const visits = localVisits(pack, entries);
  const stock = stockLeft(pack, entries);
  const room = creditLeft(pack, entries);
  const names = new Map(pack.visits.map((v) => [v.id, v.name]));

  const write = async (visitId: string, body: DocBody, words: string, total: number | null = null): Promise<void> => {
    try {
      const doc = await signInBrowser(pack.secret, { key: crypto.randomUUID(), dayId, visitId, deviceRef: deviceRefOf(await deviceId(), await nextCounter()), deviceTime: new Date().toISOString(), body });
      await outboxPut({ key: doc.key, dayId, doc, state: 'pending', answer: null, reason: null, tries: 0, words });
      setEntries(await outboxFor(dayId));
      setProblem(null);
      setOpen(null);
      setReason('');
      if (total !== null) setSlip(slipWords(doc.deviceRef, body.kind, total));
      if (online) void send();
    } catch {
      setProblem('This could not be written down on the phone. Check that the browser lets this site keep data, and try again.');
    }
  };

  const arrive = async (visitId: string) => {
    const blocked = arriveProblem(visits, names, visitId);
    if (blocked !== null) {
      setProblem(blocked);
      return;
    }
    const where = await currentPosition();
    await write(visitId, { kind: 'arrive', position: where === null ? null : { lat: where.latitude, lng: where.longitude } }, `Arrived at ${names.get(visitId) ?? 'a customer'}`);
  };

  const finish = async (visitId: string) => {
    const visit = visits.get(visitId);
    const blocked = finishProblem(visit, reason);
    if (blocked !== null) {
      setProblem(blocked);
      return;
    }
    const sold = didSomething(visit);
    await write(visitId, { kind: 'finish', outcome: sold ? 'sold' : 'no_sale', reason: sold ? '' : reason.trim() }, `Finished the visit to ${names.get(visitId) ?? 'a customer'}`);
  };

  const skip = async (visitId: string) => {
    if (reason.trim().length < 3) {
      setProblem('Say why, in a few words.');
      return;
    }
    await write(visitId, { kind: 'skip', reason: reason.trim() }, `Skipped ${names.get(visitId) ?? 'a customer'}`);
  };

  const attention = entries.filter((e) => e.state === 'attention' || e.answer === 'parked' || e.answer === 'rejected');
  return (
    <>
      <section className={`${cardClass} space-y-2`} aria-label="The day">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-lg font-bold text-fg-strong">{pack.dayNumber}</h1>
          <span data-testid="van-connection"><Chip tone={online ? 'green' : 'amber'}>{online ? 'Connected' : 'No signal'}</Chip></span>
        </div>
        <p className="text-sm text-fg-muted" data-testid="van-status">{waiting === 0 ? 'Nothing waiting to be sent.' : `${String(waiting)} ${waiting === 1 ? 'thing' : 'things'} waiting to be sent.`}</p>
        <div className="flex flex-wrap gap-2">
          {online && waiting > 0 ? <button type="button" className={`${primaryClass} min-h-11`} disabled={sending} onClick={() => void send()}>{sending ? 'Sending…' : 'Send now'}</button> : null}
          {online ? <Link href={`/rep/days/${dayId}`} className={`${buttonClass} min-h-11`}>Back to the app</Link> : null}
        </div>
        {slip === null ? null : <LiveRegion as="p" className="rounded-lg border border-line bg-surface p-3 text-sm text-fg-strong" data-testid="van-slip" kind="status">{slip}</LiveRegion>}
        {sentLines.length === 0 ? null : <ul className="space-y-1 text-sm text-fg-muted" data-testid="van-sent" aria-label="Sent">{sentLines.map((l) => <li key={l}>{l}</li>)}</ul>}
        {attention.length === 0 ? null : <LiveRegion as="p" className="text-sm text-amber-700" kind="status">{attention.length} {attention.length === 1 ? 'thing needs' : 'things need'} a person at the office: {attention.map((e) => `${e.doc.deviceRef} (${e.reason ?? 'waiting'})`).join(', ')}</LiveRegion>}
        <Tell kind="error" title={problem} />
      </section>
      <ol className="space-y-3" aria-label="Visits in order">
        {pack.visits.map((v) => {
          const local = visits.get(v.id);
          const status = local?.status ?? 'planned';
          const call = callLink(v.phone);
          const chat = whatsappLink(v.phone);
          const go = directionsLink(v.pin, v.place);
          const here = open?.visitId === v.id ? open.mode : null;
          return (
            <li key={v.id} className={`${cardClass} space-y-3`}>
              <div className="flex flex-wrap items-start gap-2">
                <div className="min-w-0 flex-1 basis-40">
                  <p className="text-base font-bold text-fg-strong">{v.name}</p>
                  {v.place === null ? null : <p className="text-sm text-fg-muted">{v.place}</p>}
                  {v.blocked ? <p className="mt-1"><Chip tone="amber">Stopped by the office</Chip></p> : null}
                </div>
                <Chip tone={TONE[status]}>{STATUS_WORDS[status]}</Chip>
              </div>
              {status === 'planned' || status === 'arrived' ? (
                <div className="flex flex-wrap gap-2" role="group" aria-label={`Reach ${v.name}`}>
                  {call === null ? null : <a className={`${buttonClass} min-h-11 flex-1`} href={call} aria-label={`Call ${v.name}`}>Call</a>}
                  {chat === null ? null : <a className={`${buttonClass} min-h-11 flex-1`} href={chat} target="_blank" rel="noopener noreferrer" aria-label={`WhatsApp ${v.name}`}>WhatsApp</a>}
                  {go === null ? null : <a className={`${buttonClass} min-h-11 flex-1`} href={go} target="_blank" rel="noopener noreferrer" aria-label={`Directions to ${v.name}`}>Directions</a>}
                </div>
              ) : null}
              {status === 'planned' && here === null ? (
                <div className="flex flex-wrap gap-2">
                  <button type="button" className={`${primaryClass} min-h-11 flex-1`} onClick={() => void arrive(v.id)} aria-label={`I am at ${v.name}`}>I am here</button>
                  <button type="button" className={`${buttonClass} min-h-11`} onClick={() => { setProblem(null); setOpen({ visitId: v.id, mode: 'skip' }); }} aria-label={`Skip ${v.name}`}>Skip</button>
                  <button type="button" className={`${buttonClass} min-h-11`} onClick={() => void write(v.id, { kind: 'closed_shop' }, `${v.name}'s shop was closed`)} aria-label={`${v.name}'s shop is closed`}>Shop closed</button>
                </div>
              ) : null}
              {status === 'arrived' && here === null ? (
                <div className="flex flex-wrap gap-2">
                  {pack.maySell ? <button type="button" className={`${primaryClass} min-h-11`} onClick={() => { setProblem(null); setOpen({ visitId: v.id, mode: 'sell' }); }} aria-label={`Sell to ${v.name}`}>Sell</button> : null}
                  {pack.mayOrder ? <button type="button" className={`${buttonClass} min-h-11`} onClick={() => { setProblem(null); setOpen({ visitId: v.id, mode: 'order' }); }} aria-label={`Take an order from ${v.name}`}>Take an order</button> : null}
                  {pack.maySell && owedNow(v, entries) > 0 ? <button type="button" className={`${buttonClass} min-h-11`} onClick={() => { setProblem(null); setOpen({ visitId: v.id, mode: 'collect' }); }} aria-label={`Take a payment from ${v.name}`}>Take a payment</button> : null}
                  {pack.maySell && pack.refundMethods.length > 0 && v.returnable.some((s) => returnLeft(s, entries).length > 0) ? <button type="button" className={`${buttonClass} min-h-11`} onClick={() => { setProblem(null); setOpen({ visitId: v.id, mode: 'return' }); }} aria-label={`Take goods back from ${v.name}`}>Take goods back</button> : null}
                  <button type="button" className={`${buttonClass} min-h-11`} onClick={() => { setProblem(null); setReason(''); setOpen({ visitId: v.id, mode: 'finish' }); }} aria-label={`Finish the visit to ${v.name}`}>Finish the visit</button>
                </div>
              ) : null}
              {here === 'sell' ? <OfflineSellForm pack={pack} visit={v} stock={stock} creditRoom={room} customer={v.name} onWrite={(body, words, total) => write(v.id, body, words, total)} onCancel={() => setOpen(null)} /> : null}
              {here === 'order' ? <OfflineOrderForm pack={pack} visit={v} customer={v.name} onWrite={(body, words, total) => write(v.id, body, words, total)} onCancel={() => setOpen(null)} /> : null}
              {here === 'collect' ? <OfflineCollectForm pack={pack} owed={owedNow(v, entries)} customer={v.name} onWrite={(body, words, total) => write(v.id, body, words, total)} onCancel={() => setOpen(null)} /> : null}
              {here === 'return' ? <OfflineReturnForm pack={pack} visit={v} entries={entries} customer={v.name} onWrite={(body, words, total) => write(v.id, body, words, total)} onCancel={() => setOpen(null)} /> : null}
              {here === 'skip' || here === 'finish' ? (
                <form aria-label={here === 'skip' ? `Skip ${v.name}` : `Finish ${v.name}`} className="space-y-3 rounded-lg border border-line bg-surface-sunken p-3" onSubmit={(e) => { e.preventDefault(); void (here === 'skip' ? skip(v.id) : finish(v.id)); }}>
                  {here === 'finish' && didSomething(local) ? <p className="text-sm text-fg-muted">Something was done here, so the visit is finished as done.</p> : (
                    <label className="block text-xs text-fg-muted">Why?
                      <input className={inputClass} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} aria-label="Why?" autoComplete="off" />
                    </label>
                  )}
                  <div className="flex flex-wrap gap-2">
                    <button type="submit" className={`${primaryClass} min-h-11`}>{here === 'skip' ? 'Skip this customer' : 'Finish the visit'}</button>
                    <button type="button" className={`${buttonClass} min-h-11`} onClick={() => setOpen(null)}>Cancel</button>
                  </div>
                </form>
              ) : null}
            </li>
          );
        })}
      </ol>
    </>
  );
}
