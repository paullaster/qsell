'use client';

import { Tell } from '@/components/feedback/Tell';
import { use, useEffect, useId, useState } from 'react';
import { CircleStop, Pencil, Plus, Send } from 'lucide-react';
import { campaignListAction, campaignProblemsAction, cancelCampaignAction, createCampaignAction, launchCampaignAction, previewAudienceAction, updateCampaignAction } from '@/server/domains/crm/campaign-actions';
import type { AudiencePreview, CampaignRow, Problem } from '@/server/domains/crm/campaigns';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { Modal } from '@/components/ui/Modal';
import { usePagedList } from '@/components/ui/usePagedList';
import { Chip, Field, LoadFailed, Message, PageHeader, attempt, buttonClass, cardClass, fieldClass, primaryClass, type Notice } from '@/components/ui/screen-kit';
import { RowActions } from '@/components/ui/data-list/RowActions';
import { DataList, type Column } from '@/components/ui/data-list/DataList';
import { FilterPanel } from '@/components/ui/data-list/ListParts';
import { useDate } from '@/components/business-time';
import { CAMPAIGN_CHANNELS, CAMPAIGN_STATUSES, EMPTY_CAMPAIGN_FILTER, MAX_SMS_CHARACTERS, type CampaignChannel, type CampaignFilter } from '@/lib/crm-campaigns';
import type { Choice } from '@/lib/payment-options';

type First = Extract<Awaited<ReturnType<typeof campaignListAction>>, { ok: true }>;

export function CampaignsClient({ firstPage }: { firstPage: ReturnType<typeof campaignListAction> }) {
  const first = use(firstPage);
  if (!first.ok) return <LoadFailed error={first.error} />;
  return <Campaigns first={first} />;
}

const TONE = { draft: 'gray', awaiting_approval: 'amber', scheduled: 'sky', sending: 'sky', sent: 'green', cancelled: 'gray' } as const;
const whole = (n: number): string => n.toLocaleString('en', { maximumFractionDigits: 0 });

function Campaigns({ first }: { first: First }) {
  const [filter, setFilter] = useState<CampaignFilter>(EMPTY_CAMPAIGN_FILTER);
  const [notice, setNotice] = useState<Notice>(null);
  const [editing, setEditing] = useState<CampaignRow | 'new' | null>(null);
  const [problems, setProblems] = useState<{ name: string; list: Problem[] } | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const can = first.data.can;
  const query = filter.query.trim();
  const list = usePagedList<CampaignRow, CampaignFilter>({
    load: async (f, cursor) => {
      const res = await campaignListAction({ ...f, cursor });
      return res.ok ? { ok: true as const, data: { rows: res.data.rows, nextCursor: res.data.nextCursor } } : res;
    },
    filters: { ...filter, query },
    initialPage: { ok: true, data: { rows: first.data.rows, nextCursor: first.data.nextCursor } },
  });
  const done = (text: string) => {
    setNotice({ kind: 'ok', text });
    setConfirming(null);
    list.reload();
  };
  const step = async (call: Promise<{ ok: boolean; error?: string; data?: unknown }>, ok: (data: unknown) => string) => {
    const r = await attempt(call);
    if (r.ok) done(ok('data' in r ? r.data : undefined));
    else setNotice({ kind: 'error', text: 'error' in r && r.error !== undefined ? r.error : 'That did not work.' });
  };
  const showProblems = async (c: CampaignRow) => {
    const r = await attempt(campaignProblemsAction({ id: c.id }));
    if (r.ok) setProblems({ name: c.name, list: r.data });
    else setNotice({ kind: 'error', text: r.error });
  };
  const columns: Column<CampaignRow>[] = [
    { id: 'name', header: 'Campaign', card: 'title', cell: (r) => (can.write && r.status === 'draft' ? <button type="button" className="text-left font-semibold text-fg-strong underline-offset-2 hover:underline" onClick={() => setEditing(r)}>{r.name}</button> : <span className="font-semibold text-fg-strong">{r.name}</span>) },
    { id: 'channel', header: 'By', width: 'w-[10%]', card: 'subtitle', cell: (r) => CAMPAIGN_CHANNELS[r.channel] },
    { id: 'status', header: 'State', width: 'w-[14%]', card: 'status', cell: (r) => <Chip tone={TONE[r.status]}>{CAMPAIGN_STATUSES[r.status]}</Chip> },
    { id: 'audience', header: 'People', width: 'w-[8%]', align: 'right', cell: (r) => (r.audienceCount === null ? '' : <span className="tabular-nums">{whole(r.audienceCount)}</span>) },
    { id: 'sent', header: 'Sent', width: 'w-[8%]', align: 'right', cell: (r) => (r.sent === 0 ? '' : <span className="tabular-nums">{whole(r.sent)}</span>) },
    { id: 'left', header: 'Still to go', width: 'w-[9%]', align: 'right', cell: (r) => (r.queued === 0 ? '' : <span className="tabular-nums">{whole(r.queued)}</span>) },
    { id: 'missed', header: 'Not reached', width: 'w-[9%]', align: 'right', cell: (r) => (r.failed + r.skipped === 0 ? '' : <button type="button" className="tabular-nums underline" onClick={() => void showProblems(r)}>{whole(r.failed + r.skipped)}</button>) },
    {
      id: 'actions',
      header: 'Actions',
      width: 'w-[14%]',
      card: 'detail',
      cell: (r) =>
        confirming === r.id ? (
          <span role="group" aria-label={`Stop ${r.name}`} className="flex flex-wrap items-center gap-1.5 text-sm">
            <span>Stop it? What has gone stays sent.</span>
            <button type="button" className={primaryClass} onClick={() => void step(cancelCampaignAction({ id: r.id }), () => `${r.name} is stopped.`)}>Yes, stop</button>
            <button type="button" className={buttonClass} onClick={() => setConfirming(null)}>Keep sending</button>
          </span>
        ) : (
          <RowActions
            subject={r.name}
            actions={[
              ...(can.write && r.status === 'draft' ? [{ id: 'edit', label: 'Edit', icon: Pencil, pinned: true, onSelect: () => setEditing(r) }] : []),
              ...(can.launch && r.status === 'draft' ? [{ id: 'send', label: 'Send', icon: Send, pinned: true, primary: true, onSelect: () => void step(launchCampaignAction({ id: r.id }), (d) => ((d as { status?: string } | undefined)?.status === 'awaiting_approval' ? `${r.name} is waiting for approval.` : `${r.name} is on its way.`)) }] : []),
              ...(can.launch && (r.status === 'sending' || r.status === 'scheduled') ? [{ id: 'stop', label: 'Stop', icon: CircleStop, danger: true, onSelect: () => setConfirming(r.id) }] : []),
            ]}
          />
        ),
    },
  ];
  const inUse = (filter.status === '' ? 0 : 1) + (query === '' ? 0 : 1);
  return (
    <div className="w-full space-y-5">
      <PageHeader title="Campaigns" intro="Messages to many customers at once." actions={can.write ? <button type="button" className={primaryClass} onClick={() => setEditing('new')}><Plus className="mr-1 inline h-4 w-4" aria-hidden /> New campaign</button> : null} />
      <Message notice={notice} />
      <FilterPanel
        search={filter.query}
        onSearch={(q) => setFilter((f) => ({ ...f, query: q }))}
        searchPlaceholder="Name of the campaign"
        inUse={inUse}
        onClear={() => setFilter(EMPTY_CAMPAIGN_FILTER)}
        main={<ChoicePicker label="State" source="crm-campaign-statuses" choice={filter.status === '' ? null : { id: filter.status, label: CAMPAIGN_STATUSES[filter.status] }} onChoice={(c) => setFilter((f) => ({ ...f, status: (c?.id ?? '') as CampaignFilter['status'] }))} placeholder="Any state" clearable />}
      />
      {list.phase === 'error' ? <Tell kind="error" title={list.error} actions={[{ label: 'Try again', onSelect: list.retry }]} /> : null}
      <DataList label="Campaigns" rows={list.rows} rowKey={(r) => r.id} rowTestId="campaign-row" columns={columns} loading={list.phase === 'loading'} empty={query === '' && inUse === 0 ? 'No campaigns yet.' : 'No campaign matches that.'} onMore={list.cursor === null ? undefined : list.loadMore} moreBusy={list.phase === 'more'} />
      {problems === null ? null : (
        <Modal title={`Not reached: ${problems.name}`} onClose={() => setProblems(null)} extraWide>
          <ul className="space-y-1.5 text-sm">
            {problems.list.map((p) => (
              <li key={`${p.address}-${p.status}`} className="flex flex-wrap justify-between gap-2 rounded-lg border border-line px-3 py-2"><span>{p.name} · {p.address}</span><span className="text-fg-muted">{p.reason ?? ''}</span></li>
            ))}
          </ul>
          <button type="button" className={`${buttonClass} mt-3`} onClick={() => setProblems(null)}>Close</button>
        </Modal>
      )}
      {editing === null ? null : <CampaignDialog campaign={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={(t) => { setEditing(null); done(t); }} />}
    </div>
  );
}

function CampaignDialog({ campaign, onClose, onSaved }: { campaign: CampaignRow | null; onClose: () => void; onSaved: (text: string) => void }) {
  const uid = useId();
  const [name, setName] = useState(campaign?.name ?? '');
  const [channel, setChannel] = useState<Choice>({ id: campaign?.channel ?? 'sms', label: CAMPAIGN_CHANNELS[campaign?.channel ?? 'sms'] });
  const [subject, setSubject] = useState(campaign?.subject ?? '');
  const [body, setBody] = useState(campaign?.body ?? '');
  const [footer, setFooter] = useState(campaign?.footer ?? '');
  const [template, setTemplate] = useState<Choice | null>(campaign?.whatsappTemplateId == null ? null : { id: campaign.whatsappTemplateId, label: campaign.whatsappTemplateName ?? '' });
  const [params, setParams] = useState(campaign?.whatsappParams.join('\n') ?? '');
  const [kind, setKind] = useState<Choice | null>(campaign?.audience.accountType === undefined ? null : { id: campaign.audience.accountType, label: campaign.audience.accountType === 'credit' ? 'Credit customers' : 'Cash customers' });
  const [group, setGroup] = useState<Choice | null>(campaign?.audience.groupId === undefined ? null : { id: campaign.audience.groupId, label: 'Chosen group' });
  const [profile, setProfile] = useState<Choice | null>(campaign?.audience.profileId === undefined ? null : { id: campaign.audience.profileId, label: 'Chosen profile' });
  const [city, setCity] = useState(campaign?.audience.city ?? '');
  const [sendOn, setSendOn] = useState('');
  const [sendTime, setSendTime] = useState('');
  const [preview, setPreview] = useState<AudiencePreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const date = useDate();
  const ch = channel.id as CampaignChannel;
  const audience = { accountType: kind?.id ?? '', groupId: group?.id ?? '', profileId: profile?.id ?? '', city };
  const signature = JSON.stringify({ ch, audience });
  useEffect(() => {
    let current = true;
    const wait = setTimeout(() => {
      const s = JSON.parse(signature) as { ch: string; audience: unknown };
      void attempt(previewAudienceAction({ channel: s.ch, audience: s.audience })).then((r) => {
        if (current && r.ok) setPreview(r.data);
      });
    }, 300);
    return () => {
      current = false;
      clearTimeout(wait);
    };
  }, [signature]);
  const save = async () => {
    setBusy(true);
    setError(null);
    const payload = { name, channel: ch, subject, body, footer, whatsappTemplateId: template?.id ?? '', whatsappParams: params.split('\n').map((p) => p.trim()).filter((p) => p !== ''), audience, sendOn, sendTime };
    const r = await attempt(campaign === null ? createCampaignAction(payload) : updateCampaignAction({ ...payload, id: campaign.id, expectedVersion: campaign.version }));
    setBusy(false);
    if (r.ok) onSaved(`${name} was saved as a draft.`);
    else setError(r.error);
  };
  const length = body.length + (ch === 'sms' && footer !== '' ? footer.length + 1 : 0);
  return (
    <Modal title={campaign === null ? 'New campaign' : campaign.name} onClose={onClose} extraWide>
      <form className="space-y-4" aria-label="Campaign" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <Tell kind="error" title={error} />
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field id={`${uid}-n`} label="Name"><input id={`${uid}-n`} className={fieldClass} value={name} onChange={(e) => setName(e.target.value)} maxLength={120} autoComplete="off" /></Field>
          <ChoicePicker label="Send by" source="crm-campaign-channels" choice={channel} onChoice={(c) => c !== null && setChannel(c)} clearable={false} />
          <Field id={`${uid}-d`} label="Day to send" hint="Empty: when you press Send."><input id={`${uid}-d`} className={fieldClass} type="date" value={sendOn} onChange={(e) => setSendOn(e.target.value)} /></Field>
          <Field id={`${uid}-t`} label="Time" hint="Empty: 08:00."><input id={`${uid}-t`} className={fieldClass} type="time" value={sendTime} onChange={(e) => setSendTime(e.target.value)} disabled={sendOn === ''} /></Field>
        </div>
        <div className="grid gap-3 lg:grid-cols-2">
          <section className="space-y-3" aria-label="The message">
            {ch === 'email' ? <Field id={`${uid}-s`} label="Subject"><input id={`${uid}-s`} className={fieldClass} value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={200} autoComplete="off" /></Field> : null}
            {ch === 'whatsapp' ? (
              <>
                <ChoicePicker label="Approved WhatsApp message" source="crm-approved-whatsapp-templates" choice={template} onChoice={setTemplate} placeholder="Search the approved messages" clearable />
                <Field id={`${uid}-p`} label="Values for {{1}}, {{2}}…" hint="One line each. {name} is the person's first name."><textarea id={`${uid}-p`} className={`${fieldClass} min-h-20`} value={params} onChange={(e) => setParams(e.target.value)} /></Field>
              </>
            ) : (
              <Field id={`${uid}-b`} label="Message" hint={ch === 'sms' ? `{name} is the person's first name. ${String(length)} of ${String(MAX_SMS_CHARACTERS)} characters.` : '{name} is the person\'s first name.'}><textarea id={`${uid}-b`} className={`${fieldClass} min-h-40`} value={body} onChange={(e) => setBody(e.target.value)} maxLength={2000} /></Field>
            )}
            {ch === 'sms' ? <Field id={`${uid}-f`} label="Closing words" hint="For example how to stop getting texts."><input id={`${uid}-f`} className={fieldClass} value={footer} onChange={(e) => setFooter(e.target.value)} maxLength={200} autoComplete="off" /></Field> : null}
          </section>
          <section className="space-y-3" aria-label="Who it goes to">
            <div className="grid gap-3 sm:grid-cols-2">
              <ChoicePicker label="Customers" source="crm-account-kinds" choice={kind} onChoice={setKind} placeholder="Credit and cash" clearable />
              <ChoicePicker label="Group" source="crm-audience-groups" choice={group} onChoice={setGroup} placeholder="Any group" clearable />
              <ChoicePicker label="Profile" source="crm-audience-profiles" choice={profile} onChoice={setProfile} placeholder="Any profile" clearable />
              <Field id={`${uid}-c`} label="Town"><input id={`${uid}-c`} className={fieldClass} value={city} onChange={(e) => setCity(e.target.value)} maxLength={80} autoComplete="off" /></Field>
            </div>
            <div className={`${cardClass} text-sm`} aria-label="Who it would reach">
              {preview === null ? <p className="text-fg-muted">Counting…</p> : (
                <>
                  <p className="text-base font-bold text-fg-strong"><span className="tabular-nums">{whole(preview.willGo)}</span> people would get it</p>
                  <p className="text-fg-muted">Of {whole(preview.contacts)} contacts, {whole(preview.withAddress)} have an address for this, {whole(preview.agreed)} have agreed, and {whole(preview.stopped)} of those have since asked to stop.</p>
                  {preview.sample.length === 0 ? null : <p className="mt-1">For example {preview.sample.join(', ')}.</p>}
                </>
              )}
            </div>
          </section>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="submit" className={primaryClass} disabled={busy}>{busy ? 'Saving…' : 'Save as draft'}</button>
          <button type="button" className={buttonClass} onClick={onClose} disabled={busy}>Close</button>
        </div>
        {campaign?.sendAt == null ? null : <p className="text-xs text-fg-muted">Goes out {date(campaign.sendAt)}.</p>}
      </form>
    </Modal>
  );
}
