'use client';

import { useId, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createAccountAction } from '@/server/domains/finance/actions';
import { RouteModal } from '@/components/admin/RouteModal';
import { accountInput, blankDraft, type AccountDraft } from '@/lib/ledger-forms';
import { AccountFields } from './AccountFields';
import { Message, PageHeader, attempt, buttonClass, cardClass, primaryClass, type Notice } from './ui';

/** A new account of the chart: its own screen, and a wide dialog over the list when it is opened from there. */
export function NewAccountClient({ variant }: { variant: 'page' | 'modal' }) {
  const uid = useId();
  const router = useRouter();
  const [draft, setDraft] = useState<AccountDraft | null>(blankDraft());
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const leave = () => {
    if (variant === 'modal') router.back();
    else router.push('/admin/finance/accounts');
  };
  const save = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    if (draft === null) return;
    setBusy(true);
    setNotice(null);
    const res = await attempt(createAccountAction(accountInput(draft)));
    setBusy(false);
    if (!res.ok) {
      setNotice({ kind: 'error', text: res.error });
      return;
    }
    if (variant === 'modal') {
      router.back();
      router.refresh();
    } else router.replace('/admin/finance/accounts');
  };
  const body = draft === null ? null : (
    <form onSubmit={(e) => void save(e)} aria-label="New account" className="space-y-5">
      <Message notice={notice} />
      <AccountFields uid={uid} draft={draft} setDraft={setDraft} />
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={busy} className={primaryClass}>{busy ? 'Saving…' : 'Save account'}</button>
        <button type="button" className={buttonClass} onClick={leave}>Cancel</button>
      </div>
    </form>
  );
  if (variant === 'modal') {
    return <RouteModal title="New account" onClose={() => router.back()} wide>{body}</RouteModal>;
  }
  return (
    <div className="w-full space-y-5">
      <PageHeader title="New account" intro="An account the books can post to. Once it has postings, its number, type and currency are fixed." />
      <div className={cardClass}>{body}</div>
    </div>
  );
}
