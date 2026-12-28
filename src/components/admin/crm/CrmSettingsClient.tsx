'use client';

import { Suspense, use, useId, useState } from 'react';
import { saveCrmSettingsAction, type crmSettingsAction } from '@/server/domains/crm/actions';
import type { leadSettingsAction } from '@/server/domains/crm/lead-actions';
import type { pipelineSettingsAction } from '@/server/domains/crm/opportunity-actions';
import { LeadSettingsPanel } from './LeadSettingsPanel';
import type { caseSetupAction } from '@/server/domains/crm/case-actions';
import type { slaSetupAction } from '@/server/domains/crm/sla-actions';
import type { inboundAddressesAction } from '@/server/domains/crm/inbox-actions';
import type { whatsappSetupAction } from '@/server/domains/crm/whatsapp-actions';
import type { socialSetupAction } from '@/server/domains/crm/social-actions';
import type { activityRulesAction } from '@/server/domains/crm/activity-actions';
import { ActivityRulesPanel } from './ActivityRulesPanel';
import type { surveyTemplatesAction } from '@/server/domains/crm/survey-actions';
import type { categoriesAction } from '@/server/domains/crm/knowledge-actions';
import { ArticleCategoriesPanel } from './ArticleCategoriesPanel';
import { CaseSetupPanel } from './CaseSetupPanel';
import { SurveyTemplatesPanel } from './SurveyTemplatesPanel';
import { SocialChannelsPanel } from './SocialChannelsPanel';
import { WhatsAppPanel } from './WhatsAppPanel';
import { InboundAddressesPanel } from './InboundAddressesPanel';
import { SlaSetupPanel } from './SlaSetupPanel';
import { PipelineSettingsPanel } from './PipelineSettingsPanel';
import type { CrmSettingsView } from '@/server/domains/crm/settings';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { Field, LoadFailed, Message, PageHeader, attempt, cardClass, fieldClass, primaryClass, type Notice } from '@/components/ui/screen-kit';
import { RECORD_SCOPES, type RecordScope } from '@/lib/crm';
import type { Choice } from '@/lib/payment-options';

export function CrmSettingsClient({ firstPromise, leadsPromise, pipelinesPromise, casesPromise, slaPromise, inboundPromise, whatsappPromise, socialPromise, rulesPromise, surveysPromise, categoriesPromise }: { firstPromise: ReturnType<typeof crmSettingsAction>; leadsPromise: ReturnType<typeof leadSettingsAction>; pipelinesPromise: ReturnType<typeof pipelineSettingsAction>; casesPromise: ReturnType<typeof caseSetupAction>; slaPromise: ReturnType<typeof slaSetupAction>; inboundPromise: ReturnType<typeof inboundAddressesAction>; whatsappPromise: ReturnType<typeof whatsappSetupAction>; socialPromise: ReturnType<typeof socialSetupAction>; rulesPromise: ReturnType<typeof activityRulesAction>; surveysPromise: ReturnType<typeof surveyTemplatesAction>; categoriesPromise: ReturnType<typeof categoriesAction> }) {
  const res = use(firstPromise);
  return res.ok ? <Body initial={res.data} leadsPromise={leadsPromise} pipelinesPromise={pipelinesPromise} casesPromise={casesPromise} slaPromise={slaPromise} inboundPromise={inboundPromise} whatsappPromise={whatsappPromise} socialPromise={socialPromise} rulesPromise={rulesPromise} surveysPromise={surveysPromise} categoriesPromise={categoriesPromise} /> : <LoadFailed error={res.error} />;
}

function Body({ initial, leadsPromise, pipelinesPromise, casesPromise, slaPromise, inboundPromise, whatsappPromise, socialPromise, rulesPromise, surveysPromise, categoriesPromise }: { initial: CrmSettingsView; leadsPromise: ReturnType<typeof leadSettingsAction>; pipelinesPromise: ReturnType<typeof pipelineSettingsAction>; casesPromise: ReturnType<typeof caseSetupAction>; slaPromise: ReturnType<typeof slaSetupAction>; inboundPromise: ReturnType<typeof inboundAddressesAction>; whatsappPromise: ReturnType<typeof whatsappSetupAction>; socialPromise: ReturnType<typeof socialSetupAction>; rulesPromise: ReturnType<typeof activityRulesAction>; surveysPromise: ReturnType<typeof surveyTemplatesAction>; categoriesPromise: ReturnType<typeof categoriesAction> }) {
  const uid = useId();
  const [saved, setSaved] = useState(initial);
  const [scope, setScope] = useState<Choice>({ id: initial.recordScope, label: RECORD_SCOPES[initial.recordScope] });
  const [from, setFrom] = useState(initial.quietFrom ?? '');
  const [to, setTo] = useState(initial.quietTo ?? '');
  const [perMinute, setPerMinute] = useState(initial.broadcastPerMinute === null ? '' : String(initial.broadcastPerMinute));
  const [quietDays, setQuietDays] = useState(initial.quietCustomerDays === null ? '' : String(initial.quietCustomerDays));
  const [chatOn, setChatOn] = useState(initial.webChatEnabled);
  const [greeting, setGreeting] = useState(initial.webChatGreeting ?? '');
  const [pauseCustomer, setPauseCustomer] = useState(initial.slaPauseCustomer);
  const [pauseHold, setPauseHold] = useState(initial.slaPauseHold);
  const [pauseInternal, setPauseInternal] = useState(initial.slaPauseInternal);
  const [idle, setIdle] = useState(initial.idleDealDays === null ? '' : String(initial.idleDealDays));
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const save = async () => {
    setBusy(true);
    setNotice(null);
    const r = await attempt(saveCrmSettingsAction({ recordScope: scope.id as RecordScope, quietFrom: from, quietTo: to, idleDealDays: idle, slaPauseCustomer: pauseCustomer, slaPauseHold: pauseHold, slaPauseInternal: pauseInternal, webChatEnabled: chatOn, webChatGreeting: greeting, broadcastPerMinute: perMinute, quietCustomerDays: quietDays, expectedVersion: saved.version }));
    setBusy(false);
    if (r.ok) {
      setSaved(r.data);
      setNotice({ kind: 'ok', text: 'Saved.' });
    } else setNotice({ kind: 'error', text: r.error });
  };
  return (
    <div className="w-full space-y-5">
      <PageHeader title="CRM settings" intro="Who sees which records, and when messages to customers are held back." />
      <Message notice={notice} />
      <form
        className={`${cardClass} space-y-4`}
        aria-label="CRM settings"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <ChoicePicker label="People see" source="crm-record-scopes" choice={scope} onChoice={(c) => c !== null && setScope(c)} clearable={false} />
          <Field id={`${uid}-from`} label="Quiet hours start" hint="Leave both empty for none.">
            <input id={`${uid}-from`} className={fieldClass} type="time" value={from} onChange={(e) => setFrom(e.target.value)} />
          </Field>
          <Field id={`${uid}-to`} label="Quiet hours end">
            <input id={`${uid}-to`} className={fieldClass} type="time" value={to} onChange={(e) => setTo(e.target.value)} />
          </Field>
          <Field id={`${uid}-bpm`} label="Campaign messages a minute" hint="Empty for the usual pace of 100."><input id={`${uid}-bpm`} className={fieldClass} inputMode="numeric" value={perMinute} onChange={(e) => setPerMinute(e.target.value)} maxLength={4} autoComplete="off" /></Field>
          <Field id={`${uid}-qd`} label="Days before a customer shows as quiet" hint="Empty to leave it out."><input id={`${uid}-qd`} className={fieldClass} inputMode="numeric" value={quietDays} onChange={(e) => setQuietDays(e.target.value)} maxLength={4} autoComplete="off" /></Field>
          <Field id={`${uid}-idle`} label="Flag deals with no change for (days)" hint="Leave empty to never flag.">
            <input id={`${uid}-idle`} className={fieldClass} inputMode="numeric" value={idle} onChange={(e) => setIdle(e.target.value)} maxLength={3} autoComplete="off" />
          </Field>
        </div>
        <fieldset className="space-y-2">
          <legend className="text-xs font-semibold text-fg">Chat box on the shop</legend>
          <label className="flex min-h-10 items-center gap-2 text-sm"><input type="checkbox" checked={chatOn} onChange={(e) => setChatOn(e.target.checked)} /> Show visitors a chat box; their messages arrive in the Inbox</label>
          <Field id={`${uid}-greet`} label="Words above the box" hint="Leave empty for none."><input id={`${uid}-greet`} className={fieldClass} value={greeting} onChange={(e) => setGreeting(e.target.value)} maxLength={300} autoComplete="off" /></Field>
        </fieldset>
        <fieldset className="space-y-1">
          <legend className="text-xs font-semibold text-fg">The service clock of a case stops while it is</legend>
          <label className="flex min-h-10 items-center gap-2 text-sm"><input type="checkbox" checked={pauseCustomer} onChange={(e) => setPauseCustomer(e.target.checked)} /> Waiting for the customer</label>
          <label className="flex min-h-10 items-center gap-2 text-sm"><input type="checkbox" checked={pauseHold} onChange={(e) => setPauseHold(e.target.checked)} /> On hold</label>
          <label className="flex min-h-10 items-center gap-2 text-sm"><input type="checkbox" checked={pauseInternal} onChange={(e) => setPauseInternal(e.target.checked)} /> Waiting for us</label>
        </fieldset>
        <p className="text-sm text-fg-muted">People with a wider permission always see more than this. Quiet hours use the business time zone and may cross midnight, such as 21:00 to 07:00.</p>
        <button type="submit" className={primaryClass} disabled={busy}>
          {busy ? 'Saving…' : 'Save'}
        </button>
        {saved.updatedBy === null ? null : <p className="text-xs text-fg-muted">Last changed by {saved.updatedBy}.</p>}
      </form>
      <Suspense fallback={<p className="text-sm text-fg-muted">Loading the lead sources…</p>}>
        <LeadSettingsPanel firstPromise={leadsPromise} />
      </Suspense>
      <Suspense fallback={<p className="text-sm text-fg-muted">Loading the pipelines…</p>}>
        <PipelineSettingsPanel firstPromise={pipelinesPromise} />
      </Suspense>
      <Suspense fallback={<p className="text-sm text-fg-muted">Loading the case set-up…</p>}>
        <CaseSetupPanel firstPromise={casesPromise} />
      </Suspense>
      <Suspense fallback={<p className="text-sm text-fg-muted">Loading WhatsApp…</p>}>
        <WhatsAppPanel firstPromise={whatsappPromise} />
      </Suspense>
      <Suspense fallback={<p className="text-sm text-fg-muted">Loading the help categories…</p>}>
        <ArticleCategoriesPanel firstPromise={categoriesPromise} />
      </Suspense>
      <Suspense fallback={<p className="text-sm text-fg-muted">Loading the surveys…</p>}>
        <SurveyTemplatesPanel firstPromise={surveysPromise} />
      </Suspense>
      <Suspense fallback={<p className="text-sm text-fg-muted">Loading the follow-up rules…</p>}>
        <ActivityRulesPanel firstPromise={rulesPromise} />
      </Suspense>
      <Suspense fallback={<p className="text-sm text-fg-muted">Loading Telegram, Messenger and Instagram…</p>}>
        <SocialChannelsPanel firstPromise={socialPromise} />
      </Suspense>
      <Suspense fallback={<p className="text-sm text-fg-muted">Loading the incoming addresses…</p>}>
        <InboundAddressesPanel firstPromise={inboundPromise} />
      </Suspense>
      <Suspense fallback={<p className="text-sm text-fg-muted">Loading the service times…</p>}>
        <h2 className="text-lg font-bold text-fg-strong">Service times</h2>
        <SlaSetupPanel firstPromise={slaPromise} />
      </Suspense>
    </div>
  );
}
