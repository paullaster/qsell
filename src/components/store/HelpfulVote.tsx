'use client';

import { LiveRegion } from '@/components/feedback/LiveRegion';
import { Tell } from '@/components/feedback/Tell';
import { useState } from 'react';

/** "Did this help?" under a help article: two buttons, one answer, and a plain thanks. */
export function HelpfulVote({ slug }: { slug: string }) {
  const [state, setState] = useState<'ask' | 'busy' | 'thanks' | 'failed'>('ask');
  const send = async (helpful: boolean) => {
    setState('busy');
    const res = await fetch(`/api/help/articles/${encodeURIComponent(slug)}/vote`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ helpful }) }).catch(() => null);
    setState(res?.ok === true ? 'thanks' : 'failed');
  };
  if (state === 'thanks') return <LiveRegion as="p" kind="status" className="text-sm text-fg-muted">Thank you for telling us.</LiveRegion>;
  return (
    <section aria-label="Was this helpful" className="flex flex-wrap items-center gap-3 border-t border-line pt-4">
      <p className="text-sm font-semibold">Did this help?</p>
      <button type="button" className="min-h-11 rounded-lg border border-line px-4 text-sm" disabled={state === 'busy'} onClick={() => void send(true)}>Yes</button>
      <button type="button" className="min-h-11 rounded-lg border border-line px-4 text-sm" disabled={state === 'busy'} onClick={() => void send(false)}>No</button>
      {state === 'failed' ? <Tell kind="error" title="That could not be sent. Try again in a moment." /> : null}
    </section>
  );
}
