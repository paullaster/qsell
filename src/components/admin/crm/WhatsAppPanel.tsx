'use client';

import { LiveRegion } from '@/components/feedback/LiveRegion';
import { use, useEffect, useId, useState } from 'react';
import { useOrigin } from './use-origin';
import { renewWhatsappVerifyTokenAction, saveWhatsappAction, setWhatsappActiveAction, syncWhatsappTemplatesAction, testWhatsappAction, whatsappSetupAction } from '@/server/domains/crm/whatsapp-actions';
import { Chip, Field, LoadFailed, Message, attempt, buttonClass, cardClass, fieldClass, primaryClass, type Notice } from '@/components/ui/screen-kit';
import { useDate } from '@/components/business-time';

type Loaded = Extract<Awaited<ReturnType<typeof whatsappSetupAction>>, { ok: true }>['data'];

export function WhatsAppPanel({ firstPromise }: { firstPromise: ReturnType<typeof whatsappSetupAction> }) {
  const res = use(firstPromise);
  return res.ok ? <Panel initial={res.data} /> : <LoadFailed error={res.error} />;
}

function Panel({ initial }: { initial: Loaded }) {
  const origin = useOrigin();
  const uid = useId();
  const date = useDate();
  const [data, setData] = useState(initial);
  const [name, setName] = useState(initial.account?.name ?? '');
  const [phoneNumberId, setPhoneNumberId] = useState(initial.account?.phoneNumberId ?? '');
  const [businessAccountId, setBusinessAccountId] = useState(initial.account?.businessAccountId ?? '');
  const [apiVersion, setApiVersion] = useState(initial.account?.apiVersion ?? 'v21.0');
  const [accessToken, setAccessToken] = useState('');
  const [appSecret, setAppSecret] = useState('');
  const [notice, setNotice] = useState<Notice>(null);
  const [verify, setVerify] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const account = data.account;
  useEffect(() => {
    if (reload === 0) return;
    let current = true;
    void attempt(whatsappSetupAction()).then((r) => {
      if (current && r.ok) setData(r.data);
    });
    return () => {
      current = false;
    };
  }, [reload]);
  const done = (text: string) => {
    setNotice({ kind: 'ok', text });
    setReload((n) => n + 1);
  };
  const save = async () => {
    setBusy(true);
    setNotice(null);
    const r = await attempt(saveWhatsappAction({ name, phoneNumberId, businessAccountId, apiVersion, accessToken, appSecret }));
    setBusy(false);
    if (r.ok) {
      setAccessToken('');
      setAppSecret('');
      if (r.data.verifyToken !== null) setVerify(r.data.verifyToken);
      done('The WhatsApp connection was saved.');
    } else setNotice({ kind: 'error', text: r.error });
  };
  const step = async (call: Promise<{ ok: boolean; error?: string; data?: unknown }>, text: (d: never) => string) => {
    setBusy(true);
    setNotice(null);
    const r = await attempt(call);
    setBusy(false);
    if (r.ok && 'data' in r) done(text(r.data as never));
    else setNotice({ kind: 'error', text: 'error' in r && r.error !== undefined ? r.error : 'That did not work.' });
  };
  const keep = (k: string): boolean => account?.secretsKept.includes(k) === true;
  return (
    <section className={`${cardClass} space-y-4`} aria-label="WhatsApp">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-bold text-fg-strong">WhatsApp {account === null ? null : <Chip tone={account.isActive ? 'green' : 'gray'}>{account.isActive ? 'On' : 'Stopped'}</Chip>}</h2>
        {account === null ? null : (
          <span className="flex flex-wrap gap-1.5">
            <button type="button" className={buttonClass} disabled={busy} onClick={() => void step(testWhatsappAction(), (d: { message: string }) => d.message)}>Test the connection</button>
            <button type="button" className={buttonClass} disabled={busy} onClick={() => void step(setWhatsappActiveAction({ active: !account.isActive }), () => (account.isActive ? 'WhatsApp is stopped.' : 'WhatsApp is on again.'))}>{account.isActive ? 'Stop WhatsApp' : 'Start WhatsApp'}</button>
          </span>
        )}
      </div>
      <p className="text-sm text-fg-muted">Messages come from and go to your own WhatsApp Business number through Meta’s WhatsApp Cloud API. The access token and the app secret are kept sealed and are never shown again.</p>
      <Message notice={notice} />
      {verify === null ? null : (
        <LiveRegion as="div" kind="status" className="space-y-1 rounded-lg border border-line bg-surface-sunken p-3 text-sm">
          <p>Give Meta this token when it asks you to verify the address. It is not shown again.</p>
          <p className="break-all font-mono text-xs">{verify}</p>
        </LiveRegion>
      )}
      {account === null ? null : (
        <div className="space-y-1 text-sm">
          <p>Give Meta this address to post messages to: <span className="break-all font-mono text-xs">{`${origin}${account.webhookPath}`}</span></p>
          {account.lastTest === null ? <p className="text-fg-muted">Not tested yet.</p> : <p className={account.lastTest.ok ? 'text-fg-muted' : 'text-red-700'}>{account.lastTest.ok ? 'Last test worked' : (account.lastTest.error ?? 'Last test failed')}, {date(account.lastTest.at)}.</p>}
          <button type="button" className={buttonClass} disabled={busy} onClick={() => void attempt(renewWhatsappVerifyTokenAction()).then((r) => { if (r.ok) { setVerify(r.data.verifyToken); setNotice({ kind: 'ok', text: 'A new token was made. The old one no longer works.' }); } else setNotice({ kind: 'error', text: r.error }); })}>Make a new verification token</button>
        </div>
      )}
      <form className="space-y-3" aria-label="WhatsApp connection" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <Field id={`${uid}-n`} label="Name"><input id={`${uid}-n`} className={fieldClass} value={name} onChange={(e) => setName(e.target.value)} maxLength={80} autoComplete="off" /></Field>
          <Field id={`${uid}-p`} label="Phone number id" hint="From Meta, WhatsApp, API setup."><input id={`${uid}-p`} className={fieldClass} value={phoneNumberId} onChange={(e) => setPhoneNumberId(e.target.value)} inputMode="numeric" maxLength={40} autoComplete="off" /></Field>
          <Field id={`${uid}-b`} label="Business account id"><input id={`${uid}-b`} className={fieldClass} value={businessAccountId} onChange={(e) => setBusinessAccountId(e.target.value)} inputMode="numeric" maxLength={40} autoComplete="off" /></Field>
          <Field id={`${uid}-v`} label="API version"><input id={`${uid}-v`} className={fieldClass} value={apiVersion} onChange={(e) => setApiVersion(e.target.value)} maxLength={10} autoComplete="off" /></Field>
          <Field id={`${uid}-t`} label="Access token" hint={keep('accessToken') ? 'Saved. Leave empty to keep it.' : undefined}><input id={`${uid}-t`} className={fieldClass} type="password" value={accessToken} onChange={(e) => setAccessToken(e.target.value)} maxLength={1000} autoComplete="off" placeholder={keep('accessToken') ? 'Saved' : ''} /></Field>
          <Field id={`${uid}-s`} label="App secret" hint={keep('appSecret') ? 'Saved. Leave empty to keep it.' : undefined}><input id={`${uid}-s`} className={fieldClass} type="password" value={appSecret} onChange={(e) => setAppSecret(e.target.value)} maxLength={200} autoComplete="off" placeholder={keep('appSecret') ? 'Saved' : ''} /></Field>
        </div>
        <button type="submit" className={primaryClass} disabled={busy}>{busy ? 'Saving…' : 'Save the connection'}</button>
      </form>
      {account === null ? null : (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-fg-strong">Message templates</h3>
            <button type="button" className={buttonClass} disabled={busy || !account.isActive} onClick={() => void step(syncWhatsappTemplatesAction(), (d: { total: number; approved: number }) => `${String(d.total)} templates fetched, ${String(d.approved)} approved.`)}>Fetch from WhatsApp</button>
          </div>
          <p className="text-xs text-fg-muted">After 24 hours without a message from the customer, only an approved template can be sent. Templates are written and approved in Meta; they are fetched here.{account.lastTemplateSyncAt === null ? '' : ` Last fetched ${date(account.lastTemplateSyncAt)}.`}</p>
          <ul className="space-y-1.5">
            {data.templates.map((t) => (
              <li key={t.id} className="rounded-lg border border-line px-3 py-2 text-sm">
                <span className="flex flex-wrap items-center gap-2"><strong>{t.name}</strong><span className="text-xs text-fg-muted">{t.language}</span><Chip tone={t.status === 'approved' ? 'green' : 'gray'}>{t.status}</Chip></span>
                <span className="mt-1 block whitespace-pre-wrap text-fg-muted">{t.body}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
