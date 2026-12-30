'use client';

import { LiveRegion } from '@/components/feedback/LiveRegion';
import { Tell } from '@/components/feedback/Tell';
import { useEffect, useId, useState } from 'react';

interface Question {
  id: string;
  text: string;
  type: 'rating' | 'nps' | 'yes_no' | 'choice' | 'text';
  required: boolean;
  options: string[];
}

type State = { phase: 'loading' } | { phase: 'ready'; intro: string | null; questions: Question[] } | { phase: 'done' } | { phase: 'closed'; error: string };

/** The page a customer opens from the link: the questions, one button, and a plain thank-you. Nothing here needs signing in. */
export function SurveyForm({ secret }: { secret: string }) {
  const uid = useId();
  const [state, setState] = useState<State>({ phase: 'loading' });
  const [answers, setAnswers] = useState<Record<string, string | number>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    void fetch(`/api/survey/${encodeURIComponent(secret)}`, { cache: 'no-store' })
      .then(async (res) => ({ ok: res.ok, data: (await res.json().catch(() => ({}))) as { intro?: string | null; questions?: Question[]; error?: string } }))
      .then(({ ok, data }) => {
        if (!current) return;
        setState(ok && data.questions !== undefined ? { phase: 'ready', intro: data.intro ?? null, questions: data.questions } : { phase: 'closed', error: data.error ?? 'This link could not be opened.' });
      })
      .catch(() => current && setState({ phase: 'closed', error: 'This page could not be reached. Check your connection and try again.' }));
    return () => {
      current = false;
    };
  }, [secret]);

  const send = async () => {
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/survey/${encodeURIComponent(secret)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ answers }) }).catch(() => null);
    setBusy(false);
    if (res === null) {
      setError('The answers could not be sent. Check your connection and try again.');
      return;
    }
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    if (res.ok) setState({ phase: 'done' });
    else if (res.status === 409 || res.status === 410) setState({ phase: 'closed', error: data.error ?? 'This survey is closed.' });
    else setError(data.error ?? 'The answers could not be sent.');
  };

  const set = (id: string, v: string | number) => setAnswers((a) => ({ ...a, [id]: v }));
  return (
    <main className="mx-auto min-h-dvh w-full max-w-2xl px-4 py-8">
      {state.phase === 'loading' ? <p className="text-sm text-fg-muted" aria-live="polite">Loading…</p> : null}
      {state.phase === 'closed' ? <Tell kind="error" title={state.error} /> : null}
      {state.phase === 'done' ? <LiveRegion as="p" kind="status" className="text-base">Thank you. Your answers were received.</LiveRegion> : null}
      {state.phase === 'ready' ? (
        <form className="space-y-6" onSubmit={(e) => { e.preventDefault(); void send(); }} aria-label="Survey">
          <h1 className="text-xl font-bold text-fg-strong">A few questions</h1>
          {state.intro === null ? null : <p className="text-sm text-fg-muted">{state.intro}</p>}
          {state.questions.map((q) => (
            <fieldset key={q.id} className="space-y-2">
              <legend className="text-sm font-semibold text-fg">{q.text}{q.required ? <span aria-hidden> *</span> : null}</legend>
              {q.type === 'rating' || q.type === 'nps' ? (
                <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={q.text}>
                  {Array.from({ length: q.type === 'rating' ? 5 : 11 }, (_, n) => (q.type === 'rating' ? n + 1 : n)).map((n) => (
                    <button key={n} type="button" role="radio" aria-checked={answers[q.id] === n} className={`min-h-11 min-w-11 rounded-lg border px-3 text-sm font-semibold ${answers[q.id] === n ? 'border-indigo-600 bg-indigo-600 text-white' : 'border-line bg-surface'}`} onClick={() => set(q.id, n)}>{n}</button>
                  ))}
                </div>
              ) : null}
              {q.type === 'yes_no' ? (
                <div className="flex gap-2" role="radiogroup" aria-label={q.text}>
                  {(['yes', 'no'] as const).map((v) => (
                    <button key={v} type="button" role="radio" aria-checked={answers[q.id] === v} className={`min-h-11 min-w-20 rounded-lg border px-3 text-sm font-semibold ${answers[q.id] === v ? 'border-indigo-600 bg-indigo-600 text-white' : 'border-line bg-surface'}`} onClick={() => set(q.id, v)}>{v === 'yes' ? 'Yes' : 'No'}</button>
                  ))}
                </div>
              ) : null}
              {q.type === 'choice' ? (
                <div className="flex flex-col gap-2" role="radiogroup" aria-label={q.text}>
                  {q.options.map((o) => (
                    <button key={o} type="button" role="radio" aria-checked={answers[q.id] === o} className={`min-h-11 rounded-lg border px-3 text-left text-sm ${answers[q.id] === o ? 'border-indigo-600 bg-indigo-600 text-white' : 'border-line bg-surface'}`} onClick={() => set(q.id, o)}>{o}</button>
                  ))}
                </div>
              ) : null}
              {q.type === 'text' ? (
                <>
                  <label htmlFor={`${uid}-${q.id}`} className="sr-only">{q.text}</label>
                  <textarea id={`${uid}-${q.id}`} className="min-h-24 w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm" value={String(answers[q.id] ?? '')} onChange={(e) => set(q.id, e.target.value)} maxLength={2000} />
                </>
              ) : null}
            </fieldset>
          ))}
          <Tell kind="error" title={error} />
          <button type="submit" className="min-h-11 rounded-lg bg-indigo-600 px-5 text-sm font-semibold text-white disabled:opacity-60" disabled={busy}>{busy ? 'Sending…' : 'Send my answers'}</button>
        </form>
      ) : null}
    </main>
  );
}
