'use client';

import { LiveRegion } from '@/components/feedback/LiveRegion';
import { use, useEffect, useState } from 'react';
import { createInboundAddressAction, inboundAddressesAction, setInboundAddressActiveAction } from '@/server/domains/crm/inbox-actions';
import { Chip, LoadFailed, Message, attempt, buttonClass, cardClass, primaryClass, type Notice } from '@/components/ui/screen-kit';
import { INBOX_CHANNELS, POSTED_CHANNELS, type InboxChannel } from '@/lib/crm-inbox';

type Loaded = Extract<Awaited<ReturnType<typeof inboundAddressesAction>>, { ok: true }>['data'];

export function InboundAddressesPanel({ firstPromise }: { firstPromise: ReturnType<typeof inboundAddressesAction> }) {
  const res = use(firstPromise);
  return res.ok ? <Panel initial={res.data} /> : <LoadFailed error={res.error} />;
}

function Panel({ initial }: { initial: Loaded }) {
  const [rows, setRows] = useState(initial);
  const [notice, setNotice] = useState<Notice>(null);
  const [fresh, setFresh] = useState<{ channel: InboxChannel; url: string } | null>(null);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    if (reload === 0) return;
    let current = true;
    void attempt(inboundAddressesAction()).then((r) => {
      if (current && r.ok) setRows(r.data);
    });
    return () => {
      current = false;
    };
  }, [reload]);
  const make = async (channel: InboxChannel) => {
    setNotice(null);
    const r = await attempt(createInboundAddressAction({ channel }));
    if (r.ok) {
      setFresh({ channel, url: `${window.location.origin}${r.data.path}` });
      setReload((n) => n + 1);
    } else setNotice({ kind: 'error', text: r.error });
  };
  return (
    <section className={`${cardClass} space-y-3`} aria-label="Incoming addresses">
      <h2 className="text-base font-bold text-fg-strong">Where incoming messages are posted</h2>
      <p className="text-sm text-fg-muted">Give your SMS or mail provider this address to post incoming messages to. It holds a secret, shown once. Making a new one stops the old one working. Texts go out through the default connection in SMS Providers.</p>
      <Message notice={notice} />
      {fresh === null ? null : (
        <LiveRegion as="div" kind="status" className="space-y-1 rounded-lg border border-line bg-surface-sunken p-3 text-sm">
          <p>The address for {INBOX_CHANNELS[fresh.channel]}. Copy it now: it is not shown again.</p>
          <p className="break-all font-mono text-xs">{fresh.url}</p>
        </LiveRegion>
      )}
      <ul className="space-y-1.5">
        {POSTED_CHANNELS.map((c) => {
          const have = rows.find((r) => r.channel === c);
          return (
            <li key={c} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line px-3 py-2 text-sm">
              <span>{INBOX_CHANNELS[c]} {have === undefined ? <Chip tone="gray">No address yet</Chip> : <span className="font-mono text-xs text-fg-muted">…{have.hint}</span>} {have === undefined || have.isActive ? null : <Chip tone="gray">Stopped</Chip>}</span>
              <span className="flex gap-1.5">
                {have === undefined ? null : <button type="button" className={buttonClass} onClick={() => void attempt(setInboundAddressActiveAction({ channel: c, active: !have.isActive })).then(() => setReload((n) => n + 1))}>{have.isActive ? 'Stop it' : 'Use it again'}</button>}
                <button type="button" className={primaryClass} onClick={() => void make(c)}>{have === undefined ? 'Make an address' : 'Make a new address'}</button>
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
