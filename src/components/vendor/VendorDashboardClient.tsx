'use client';

import Link from 'next/link';
import { use, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useModalKeys } from '@/components/ui/useModalKeys';
import { useWhen } from '@/components/business-time';
import { requestReviewAction, type portalOverviewAction } from '@/server/domains/vendors/portal-actions';
import { VENDOR_BLOCK, VENDOR_STATUS } from '@/lib/vendor-forms';
import { SECTIONS } from '@/lib/vendor-profile';
import { Chip, LoadFailed, Message, PageHeader, attempt, buttonClass, cardClass, fieldClass, primaryClass, type Notice } from '@/components/ui/screen-kit';

const TONE = { not_started: 'gray', draft: 'amber', complete: 'green' } as const;
const WORDS = { not_started: 'Not started', draft: 'In progress', complete: 'Complete' } as const;

const NEXT_STEP: Record<string, string> = {
  registered: 'Your account is created. Complete your business profile and send it for review.',
  profile_in_progress: 'Keep going: complete your business profile and send it for review.',
  profile_submitted: 'Your profile has been sent. We will review it soon.',
  under_review: 'Your profile is being reviewed.',
  revision_requested: 'We asked for changes to your profile. Open your profile to see what to fix.',
  active: 'Your business is active. Keep your profile, contacts and documents current, apply for relevant categories, and use the menu below to manage requests, orders and invoices.',
  suspended: 'Your account is suspended. Contact the buyer for the reason and the way back.',
  rejected: 'Your application was not accepted. Contact the buyer if you believe this is a mistake.',
};

export function VendorDashboardClient({ overviewPromise }: { overviewPromise: ReturnType<typeof portalOverviewAction> }) {
  const res = use(overviewPromise);
  if (!res.ok) return <LoadFailed error={res.error} />;
  const v = res.data;
  const state = VENDOR_STATUS[v.status] ?? { label: v.status, tone: 'gray' as const };
  let standingMessage = v.standingReason;
  if (standingMessage === null) {
    if (v.status === 'archived') standingMessage = 'This vendor account is archived.';
    else if (v.status === 'suspended') standingMessage = 'This vendor account is suspended.';
    else standingMessage = `Transactions are blocked: ${VENDOR_BLOCK[v.block] ?? v.block}.`;
  }
  const closed = v.status === 'rejected' || v.status === 'archived';
  return (
    <div className="space-y-5">
      <PageHeader
        title={v.legalName}
        intro={
          <span className="flex flex-wrap items-center gap-2">
            {v.number === null ? null : `Vendor ${v.number}`}
            <Chip tone={state.tone}>{state.label}</Chip>
            {v.block === 'none' ? null : <Chip tone="red">{VENDOR_BLOCK[v.block] ?? v.block}</Chip>}
          </span>
        }
      />
      {closed ? null : <p className="text-sm text-fg">{NEXT_STEP[v.status] ?? 'Your account is being reviewed.'}</p>}
      {closed ? <ClosedApplication v={v} /> : null}
      {!closed && (v.block !== 'none' || v.status === 'suspended') ? (
        <section aria-label="Account access status" className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-4">
          <h2 className="text-sm font-bold text-fg-strong">Some vendor actions are paused</h2>
          <p className="mt-1 text-sm text-fg-muted">{standingMessage}</p>
        </section>
      ) : null}
      {closed ? null : <section aria-label="Your profile" className={cardClass}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-fg-strong">Your profile</h2>
          <Link href="/vendor/profile" className={buttonClass}>Open my profile</Link>
        </div>
        {v.sections === null ? null : (
          <ol className="mt-3 divide-y divide-line text-sm">
            {SECTIONS.map((s) => (
              <li key={s.id} className="flex items-center justify-between gap-2 py-2">
                <Link href={`/vendor/profile/${s.id}`} className="font-medium text-indigo-600 hover:underline">{s.label}</Link>
                <Chip tone={TONE[v.sections?.[s.id] ?? 'not_started']}>{WORDS[v.sections?.[s.id] ?? 'not_started']}</Chip>
              </li>
            ))}
          </ol>
        )}
      </section>}
      {v.status === 'active' ? (
        <section aria-label="Prequalification" className={cardClass}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-fg-strong">Prequalification</h2>
            <Link href="/vendor/prequalification" className={buttonClass}>Open prequalification</Link>
          </div>
          <p className="mt-1 text-sm text-fg-muted">Apply to be qualified for the kinds of work you do, and follow your applications.</p>
        </section>
      ) : null}
      {v.status === 'active' ? (
        <section aria-label="Requests for quotation" className={cardClass}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-fg-strong">Requests for quotation</h2>
            <Link href="/vendor/rfqs" className={buttonClass}>Open my requests</Link>
          </div>
          <p className="mt-1 text-sm text-fg-muted">Requests you were invited to, your quotes, and the results.</p>
        </section>
      ) : null}
      {v.status === 'active' ? (
        <section aria-label="Purchase orders" className={cardClass}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-fg-strong">Purchase orders</h2>
            <Link href="/vendor/orders" className={buttonClass}>Open my orders</Link>
          </div>
          <p className="mt-1 text-sm text-fg-muted">Orders sent to you, to read and confirm.</p>
        </section>
      ) : null}
      {v.status === 'active' ? (
        <section aria-label="Invoices" className={cardClass}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-fg-strong">Invoices</h2>
            <Link href="/vendor/invoices" className={buttonClass}>Open my invoices</Link>
          </div>
          <p className="mt-1 text-sm text-fg-muted">Invoice us for what was delivered, and follow each invoice until it is paid.</p>
        </section>
      ) : null}
      {v.status === 'active' ? (
        <section aria-label="Credit notes" className={cardClass}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-fg-strong">Credit notes</h2>
            <Link href="/vendor/credits" className={buttonClass}>Open my credit notes</Link>
          </div>
          <p className="mt-1 text-sm text-fg-muted">If you billed too much on an invoice, send a credit note for it.</p>
        </section>
      ) : null}
      {v.status === 'active' ? (
        <section aria-label="Payments" className={cardClass}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-fg-strong">Payments</h2>
            <Link href="/vendor/payments" className={buttonClass}>Open my payments</Link>
          </div>
          <p className="mt-1 text-sm text-fg-muted">What we have paid you, with the invoices each payment covers.</p>
        </section>
      ) : null}
      {v.yourRole === 'owner' && !closed ? (
        <section aria-label="Your team" className={cardClass}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-fg-strong">Your team</h2>
            <Link href="/vendor/team" className={buttonClass}>Manage my team</Link>
          </div>
          <p className="mt-1 text-sm text-fg-muted">Invite colleagues in finance or sales and choose what each can do.</p>
        </section>
      ) : null}
      {closed || v.supportEmail.trim() === '' ? null : (
        <section aria-label="Need help" className={cardClass}>
          <h2 className="text-sm font-bold text-fg-strong">Questions about your account?</h2>
          <a className="mt-2 inline-flex min-h-10 items-center font-semibold text-indigo-600 underline underline-offset-2" href={`mailto:${v.supportEmail}`}>{v.supportEmail}</a>
        </section>
      )}
      <p className="text-xs text-fg-muted">Signed in as {v.yourName} ({v.yourRole}).</p>
    </div>
  );
}

type Overview = Extract<Awaited<ReturnType<typeof portalOverviewAction>>, { ok: true }>['data'];

/** The card for an application that was not accepted: the reason, and the way to ask for a second look from here. */
function ClosedApplication({ v }: { v: Overview }) {
  const router = useRouter();
  const when = useWhen();
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const dialogRef = useModalKeys<HTMLElement>(() => setOpen(false));
  const asked = v.reviewRequest;
  const waiting = asked?.status === 'open';
  const canAsk = v.status === 'rejected' && v.yourRole === 'owner' && !waiting;
  const send = async () => {
    setBusy(true);
    setNotice(null);
    const res = await attempt(requestReviewAction(message));
    setBusy(false);
    if (!res.ok) {
      setNotice({ kind: 'error', text: res.error });
      return;
    }
    setOpen(false);
    setMessage('');
    router.refresh();
  };
  return (
    <section aria-label="Your application" className="space-y-3 rounded-xl border border-red-500/30 bg-red-500/5 p-4">
      <h2 className="text-sm font-bold text-fg-strong">{v.status === 'rejected' ? 'Your application was not accepted' : 'This vendor account is closed'}</h2>
      {v.standingReason === null ? null : <p className="text-sm text-fg">{v.standingReason}</p>}
      {asked === null ? null : (
        <div className="rounded-lg border border-line bg-surface-raised p-3 text-sm" role={waiting ? undefined : 'status'}>
          <p className="font-semibold text-fg-strong">
            {answerFor(asked.status, when(asked.requestedAt))}
          </p>
          {asked.decisionNote === null ? null : <p className="mt-1 text-fg">{asked.decisionNote}</p>}
          <p className="mt-1 text-xs text-fg-muted">You wrote: {asked.message}</p>
        </div>
      )}
      {canAsk ? <div><button type="button" className={primaryClass} onClick={() => { setNotice(null); setOpen(true); }}>{asked === null ? 'Ask for a review' : 'Ask again'}</button></div> : null}
      {v.supportEmail.trim() === '' ? null : <p className="text-xs text-fg-muted">You can also write to <a className="font-semibold text-indigo-600 underline" href={`mailto:${v.supportEmail}`}>{v.supportEmail}</a>.</p>}
      {open ? (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-backdrop/70 p-2 backdrop-blur-sm sm:p-6" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) setOpen(false); }}>
          <section ref={dialogRef} role="dialog" aria-modal="true" aria-label="Ask for a review" className="w-full max-w-2xl overflow-hidden rounded-2xl border border-line bg-surface-raised shadow-2xl">
            <header className="border-b border-line p-4"><h2 className="font-semibold text-fg-strong">Ask for a review</h2></header>
            <form onSubmit={(e) => { e.preventDefault(); void send(); }} noValidate className="space-y-4 p-4" aria-label="Ask for a review">
              {v.standingReason === null ? null : <p className="rounded-lg bg-surface-sunken p-3 text-sm text-fg"><span className="font-semibold">Why it was not accepted: </span>{v.standingReason}</p>}
              <Message notice={notice} />
              <div>
                <label htmlFor="review-message" className="block text-xs font-semibold text-fg-muted">What has changed, or what did we get wrong?</label>
                <textarea id="review-message" value={message} onChange={(e) => setMessage(e.target.value)} rows={5} maxLength={2000} className={fieldClass} />
                <p className="mt-1 text-xs text-fg-muted">{message.trim().length} of 2000</p>
              </div>
              <div className="flex flex-wrap justify-end gap-2">
                <button type="button" className={buttonClass} disabled={busy} onClick={() => setOpen(false)}>Cancel</button>
                <button type="submit" className={primaryClass} disabled={busy || message.trim().length < 10}>{busy ? 'Sending…' : 'Send'}</button>
              </div>
            </form>
          </section>
        </div>
      ) : null}
    </section>
  );
}

const answerFor = (status: 'open' | 'reopened' | 'upheld', sentOn: string): string => {
  if (status === 'open') return `You asked for a review on ${sentOn}. We will reply here and by email.`;
  return status === 'upheld' ? 'We looked again and kept our decision.' : 'We opened your application again. Update your profile and send it for review.';
};
