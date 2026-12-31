'use client';

import { LiveRegion } from '@/components/feedback/LiveRegion';
import { use, useEffect, useId, useState } from 'react';
import { useOrigin } from './use-origin';
import { registerTelegramAction, renewSocialTokenAction, saveSocialAction, setSocialActiveAction, socialSetupAction, testSocialAction } from '@/server/domains/crm/social-actions';
import { Chip, Field, LoadFailed, Message, attempt, buttonClass, cardClass, fieldClass, primaryClass, type Notice } from '@/components/ui/screen-kit';
import { useDate } from '@/components/business-time';
import { CHANNEL_DEFS, SOCIAL_CHANNELS, type SocialChannel } from '@/lib/crm-social';

type Loaded = Extract<Awaited<ReturnType<typeof socialSetupAction>>, { ok: true }>['data'];

export function SocialChannelsPanel({ firstPromise }: { firstPromise: ReturnType<typeof socialSetupAction> }) {
  const res = use(firstPromise);
  return res.ok ? <Panel initial={res.data} /> : <LoadFailed error={res.error} />;
}

function Panel({ initial }: { initial: Loaded }) {
  const [rows, setRows] = useState(initial);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    if (reload === 0) return;
    let current = true;
    void attempt(socialSetupAction()).then((r) => {
      if (current && r.ok) setRows(r.data);
    });
    return () => {
      current = false;
    };
  }, [reload]);
  return (
    <div className="grid gap-5 lg:grid-cols-3">
      {SOCIAL_CHANNELS.map((c) => (
        <Card key={c} channel={c} account={rows.find((r) => r.channel === c) ?? null} onChanged={() => setReload((n) => n + 1)} />
      ))}
    </div>
  );
}

function Card({ channel, account, onChanged }: { channel: SocialChannel; account: Loaded[number] | null; onChanged: () => void }) {
  const origin = useOrigin();
  const uid = useId();
  const date = useDate();
  const def = CHANNEL_DEFS[channel];
  const [name, setName] = useState(account?.name ?? '');
  const [values, setValues] = useState<Record<string, string>>(account?.values ?? {});
  const [secrets, setSecrets] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<Notice>(null);
  const [token, setToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    setNotice(null);
    const r = await attempt(saveSocialAction({ channel, name, ...values, ...secrets }));
    setBusy(false);
    if (r.ok) {
      setSecrets({});
      if (r.data.checkToken !== null) setToken(r.data.checkToken);
      setNotice({ kind: 'ok', text: `${def.label} was saved.` });
      onChanged();
    } else setNotice({ kind: 'error', text: r.error });
  };
  const run = async (call: Promise<{ ok: boolean; error?: string; data?: unknown }>, words: (d: never) => string) => {
    setBusy(true);
    setNotice(null);
    const r = await attempt(call);
    setBusy(false);
    if (r.ok && 'data' in r) {
      setNotice({ kind: 'ok', text: words(r.data as never) });
      onChanged();
    } else setNotice({ kind: 'error', text: 'error' in r && r.error !== undefined ? r.error : 'That did not work.' });
  };
  return (
    <section className={`${cardClass} space-y-3`} aria-label={def.label}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-bold text-fg-strong">{def.label} {account === null ? null : <Chip tone={account.isActive ? 'green' : 'gray'}>{account.isActive ? 'On' : 'Stopped'}</Chip>}</h2>
        {account === null ? null : (
          <span className="flex flex-wrap gap-1.5">
            <button type="button" className={buttonClass} disabled={busy} onClick={() => void run(testSocialAction({ channel }), (d: { message: string }) => d.message)}>Test</button>
            <button type="button" className={buttonClass} disabled={busy} onClick={() => void run(setSocialActiveAction({ channel, active: !account.isActive }), () => (account.isActive ? `${def.label} is stopped.` : `${def.label} is on again.`))}>{account.isActive ? 'Stop' : 'Start'}</button>
          </span>
        )}
      </div>
      <p className="text-sm text-fg-muted">{def.summary}</p>
      <Message notice={notice} />
      {token === null ? null : (
        <LiveRegion as="div" kind="status" className="space-y-1 rounded-lg border border-line bg-surface-sunken p-3 text-sm">
          <p>{channel === 'telegram' ? 'Telegram will send this secret with every post. It is registered for you by the button below, and is not shown again.' : 'Give Meta this token when it asks you to verify the address. It is not shown again.'}</p>
          <p className="break-all font-mono text-xs">{token}</p>
        </LiveRegion>
      )}
      {account === null ? null : (
        <div className="space-y-1 text-sm">
          <p>Address for incoming messages: <span className="break-all font-mono text-xs">{`${origin}${account.webhookPath}`}</span></p>
          {account.lastTest === null ? <p className="text-fg-muted">Not tested yet.</p> : <p className={account.lastTest.ok ? 'text-fg-muted' : 'text-red-700'}>{account.lastTest.ok ? 'Last test worked' : (account.lastTest.error ?? 'Last test failed')}, {date(account.lastTest.at)}.</p>}
          <span className="flex flex-wrap gap-1.5">
            {channel === 'telegram' ? <button type="button" className={buttonClass} disabled={busy} onClick={() => void run(registerTelegramAction(), () => 'Telegram was told where to post.')}>Tell Telegram where to post</button> : null}
            <button type="button" className={buttonClass} disabled={busy} onClick={() => void attempt(renewSocialTokenAction({ channel })).then((r) => { if (r.ok) { setToken(r.data.checkToken); setNotice({ kind: 'ok', text: 'A new token was made. The old one no longer works.' }); } else setNotice({ kind: 'error', text: r.error }); })}>Make a new token</button>
          </span>
        </div>
      )}
      <form className="space-y-2" aria-label={`${def.label} connection`} onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <Field id={`${uid}-n`} label="Name"><input id={`${uid}-n`} className={fieldClass} value={name} onChange={(e) => setName(e.target.value)} maxLength={80} autoComplete="off" /></Field>
        {def.settings.map((f) => (
          <Field key={f.key} id={`${uid}-${f.key}`} label={f.label} hint={f.hint}><input id={`${uid}-${f.key}`} className={fieldClass} value={values[f.key] ?? ''} onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))} maxLength={60} autoComplete="off" /></Field>
        ))}
        {def.secrets.map((f) => {
          const have = account?.secretsKept.includes(f.key) === true;
          return (
            <Field key={f.key} id={`${uid}-${f.key}`} label={f.label} hint={have ? 'Saved. Leave empty to keep it.' : undefined}>
              <input id={`${uid}-${f.key}`} className={fieldClass} type="password" value={secrets[f.key] ?? ''} onChange={(e) => setSecrets((v) => ({ ...v, [f.key]: e.target.value }))} maxLength={1000} autoComplete="off" placeholder={have ? 'Saved' : ''} />
            </Field>
          );
        })}
        <button type="submit" className={primaryClass} disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
      </form>
    </section>
  );
}
