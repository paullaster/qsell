'use client';

import { useId, useState } from 'react';
import { useRouter } from 'next/navigation';
import { cancelVendorInvitationAction, inviteVendorOwnerAction, resendVendorInvitationAction } from '@/server/domains/vendors/admin-actions';
import { InlineConfirm } from '@/components/ui/InlineConfirm';
import { Chip, Field, Message, attempt, buttonClass, cardClass, fieldClass, primaryClass, type Notice } from '@/components/ui/screen-kit';
import { DataList } from '@/components/ui/data-list/DataList';
import { useModalKeys } from '@/components/ui/useModalKeys';
import { useWhen } from '@/components/business-time';
import { initialsOf, personStanding, roleWords } from '@/lib/vendor-rounds';

type Result = { ok: true } | { ok: false; error: string };

export interface PortalPerson {
  id: string;
  name: string;
  email: string;
  role: string;
  status: string;
  lastLoginAt: string | null;
  joined: boolean;
  deliveryStatus?: string | null;
  expiresAt?: string | null;
  expired?: boolean;
}

/**
 * The people who can sign in for a vendor: who they are, their role, whether they have joined, when they last signed in, and the steps
 * for an invitation that has not been taken up. A vendor with no owner gets one invited from here, in a window.
 */
export function VendorPeoplePanel({ vendorId, people, canInvite, archived }: { vendorId: string; people: PortalPerson[]; canInvite: boolean; archived: boolean }) {
  const uid = useId();
  const router = useRouter();
  const when = useWhen();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const [open, setOpen] = useState(false);
  const [who, setWho] = useState({ name: '', email: '' });
  const dialogRef = useModalKeys<HTMLElement>(() => setOpen(false));
  const hasOwner = people.some((p) => p.status === 'active' && p.role === 'owner');
  const mayInviteOwner = canInvite && !hasOwner && !archived;

  const act = async (call: Promise<Result>, done: string): Promise<boolean> => {
    setBusy(true);
    setNotice(null);
    const res = await attempt(call);
    setBusy(false);
    if (!res.ok) {
      setNotice({ kind: 'error', text: res.error });
      if (res.error.toLowerCase().includes('invitation is saved')) {
        setOpen(false);
        router.refresh();
      }
      return false;
    }
    setNotice({ kind: 'ok', text: done });
    router.refresh();
    return true;
  };

  return (
    <section aria-label="Portal users" className={`${cardClass} space-y-3`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-bold text-fg-strong">People who can sign in</h3>
        {mayInviteOwner ? <button type="button" className={primaryClass} onClick={() => { setNotice(null); setOpen(true); }}>Invite the owner</button> : null}
      </div>
      {open ? null : <Message notice={notice} />}
      {mayInviteOwner && people.length === 0 ? <p className="text-sm text-fg-muted">Nobody can sign in for this vendor yet. Invite the owner of the business and they will choose their own password from a one-use link.</p> : null}
      <DataList
        label="People who can sign in"
        rows={people}
        rowKey={(u) => u.id}
        empty={mayInviteOwner ? null : 'Nobody has a vendor portal login for this vendor.'}
        columns={[
          {
            id: 'person', header: 'Person', card: 'title',
            cell: (u) => (
              <span className="flex items-center gap-3">
                <span aria-hidden className="flex size-9 shrink-0 items-center justify-center rounded-full bg-indigo-600/10 text-xs font-bold text-indigo-700">{initialsOf(u.name)}</span>
                <span className="font-semibold text-fg-strong">{u.name}</span>
              </span>
            ),
          },
          { id: 'email', header: 'Email', width: 'w-[24%]', card: 'subtitle', cell: (u) => u.email },
          { id: 'role', header: 'Role', width: 'w-[10%]', card: 'detail', cell: (u) => roleWords(u.role) },
          {
            id: 'status', header: 'Status', width: 'w-[22%]', card: 'status',
            cell: (u) => {
              const st = personStanding(u);
              return (
                <span className="flex flex-wrap items-center gap-1.5">
                  <Chip tone={st.main.tone}>{st.main.text}</Chip>
                  {st.attention.map((a) => <Chip key={a} tone="red">{a}</Chip>)}
                </span>
              );
            },
          },
          { id: 'last', header: 'Last signed in', width: 'w-[14%]', card: 'detail', cell: (u) => (u.lastLoginAt === null ? null : when(u.lastLoginAt)) },
          {
            id: 'steps', header: 'Actions', width: 'w-[18%]', align: 'right', card: 'detail',
            cell: (u) => {
              if (!canInvite) return null;
              const pending = u.status === 'active' && !u.joined;
              if (!pending && u.status !== 'expired') return null;
              return (
                <span className="flex flex-wrap items-center justify-end gap-2">
                  <button type="button" className={buttonClass} disabled={busy} onClick={() => void act(resendVendorInvitationAction(vendorId, u.id), u.status === 'expired' || u.expired === true ? 'A new invitation was sent.' : 'Invitation resent.')} aria-label={`${u.status === 'expired' || u.expired === true ? 'Send a new invitation to' : 'Resend the invitation to'} ${u.email}`}>
                    {u.status === 'expired' || u.expired === true ? 'Send again' : 'Resend'}
                  </button>
                  {pending && u.expired !== true ? <InlineConfirm label={`Cancel the invitation to ${u.email}`} action="Cancel invitation" confirm="Yes, cancel it" busy={busy} onConfirm={() => void act(cancelVendorInvitationAction(vendorId, u.id), 'The invitation was cancelled.')} /> : null}
                </span>
              );
            },
          },
        ]}
      />
      {open ? (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-backdrop/70 p-2 backdrop-blur-sm sm:p-6" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) setOpen(false); }}>
          <section ref={dialogRef} role="dialog" aria-modal="true" aria-label="Invite the owner" className="w-full max-w-2xl overflow-hidden rounded-2xl border border-line bg-surface-raised shadow-2xl">
            <header className="border-b border-line p-4"><h2 className="font-semibold text-fg-strong">Invite the owner</h2></header>
            <form className="space-y-4 p-4" aria-label="Invite the owner" noValidate onSubmit={(e) => { e.preventDefault(); void act(inviteVendorOwnerAction(vendorId, who), 'The invitation was sent.').then((ok) => { if (ok) { setWho({ name: '', email: '' }); setOpen(false); } }); }}>
              <Message notice={notice} />
              <p className="text-sm text-fg">Invite the real owner of the business. They choose their own password from a one-use link in the email.</p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field id={`${uid}-n`} label="Owner’s full name" hint="This name appears in the portal and in the email."><input id={`${uid}-n`} value={who.name} onChange={(e) => setWho((p) => ({ ...p, name: e.target.value }))} className={fieldClass} required maxLength={120} autoComplete="off" /></Field>
                <Field id={`${uid}-e`} label="Owner’s email"><input id={`${uid}-e`} type="email" value={who.email} onChange={(e) => setWho((p) => ({ ...p, email: e.target.value }))} className={fieldClass} required maxLength={160} autoComplete="off" /></Field>
              </div>
              <div className="flex flex-wrap justify-end gap-2">
                <button type="button" className={buttonClass} disabled={busy} onClick={() => setOpen(false)}>Cancel</button>
                <button type="submit" className={primaryClass} disabled={busy}>{busy ? 'Sending…' : 'Send the invitation'}</button>
              </div>
            </form>
          </section>
        </div>
      ) : null}
    </section>
  );
}
