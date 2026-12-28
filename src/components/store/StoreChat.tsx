'use client';

import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import { MessageCircle, X } from 'lucide-react';

interface Line {
  id: number;
  from: 'visitor' | 'shop';
  text: string;
}

const KEY = 'shop-chat-token';
const POLL_MS = 6000;

/**
 * The shop's chat box. A visitor writes a few words and the team answers from the Inbox; the answer appears here without reloading. The visitor's
 * place in the conversation is kept by a token the server made, in this browser only. A hidden field catches programs.
 */
export function StoreChat({ greeting }: { greeting: string | null }) {
  const uid = useId();
  const [open, setOpen] = useState(false);
  // The token lives in this browser only; the server renders without it, so nothing differs on first paint.
  const stored = useSyncExternalStore(() => () => undefined, () => window.localStorage.getItem(KEY), () => null);
  const [made, setToken] = useState<string | null>(null);
  const token = made ?? stored;
  const [name, setName] = useState('');
  const [text, setText] = useState('');
  const [trap, setTrap] = useState('');
  const [lines, setLines] = useState<Line[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const last = useRef(0);

  useEffect(() => {
    if (!open || token === null) return undefined;
    let current = true;
    const poll = async () => {
      const res = await fetch(`/api/store/chat?token=${encodeURIComponent(token)}&after=${String(last.current)}`, { cache: 'no-store' }).catch(() => null);
      if (!current || res?.ok !== true) return;
      const data = (await res.json()) as { lines?: (Line & { at: string })[] };
      const fresh = data.lines ?? [];
      if (fresh.length > 0) {
        last.current = Math.max(last.current, ...fresh.map((l) => l.id));
        setLines((old) => [...old, ...fresh.filter((l) => !old.some((o) => o.id === l.id))]);
      }
    };
    void poll();
    const timer = setInterval(() => void poll(), POLL_MS);
    return () => {
      current = false;
      clearInterval(timer);
    };
  }, [open, token]);

  const send = async () => {
    setBusy(true);
    setError(null);
    const res = await fetch('/api/store/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, name, text, website: trap }) }).catch(() => null);
    setBusy(false);
    if (res === null) {
      setError('The message could not be sent. Check your connection and try again.');
      return;
    }
    const data = (await res.json().catch(() => ({}))) as { token?: string; error?: string };
    if (data.token !== undefined && data.token !== token) {
      window.localStorage.setItem(KEY, data.token);
      setToken(data.token);
    }
    if (!res.ok) {
      setError(data.error ?? 'The message could not be sent.');
      return;
    }
    setText('');
    // Show what was just written at once; the next poll adds the shop's answer and replaces nothing.
    setLines((old) => [...old, { id: -Date.now(), from: 'visitor', text }]);
  };

  return (
    <div className="fixed bottom-4 right-4 z-40">
      {open ? (
        <section role="dialog" aria-label="Chat with us" className="flex max-h-[80dvh] w-[min(22rem,calc(100vw-2rem))] flex-col rounded-2xl border border-line bg-surface-raised shadow-2xl">
          <header className="flex items-center justify-between gap-2 border-b border-line px-4 py-3">
            <h2 className="text-sm font-bold text-fg-strong">Chat with us</h2>
            <button type="button" aria-label="Close the chat" className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-fg-muted hover:bg-hover" onClick={() => setOpen(false)}>
              <X className="h-5 w-5" aria-hidden />
            </button>
          </header>
          <div className="min-h-32 flex-1 space-y-2 overflow-y-auto px-4 py-3 text-sm" aria-live="polite">
            {greeting === null || lines.length > 0 ? null : <p className="text-fg-muted">{greeting}</p>}
            {lines.map((l) => (
              <p key={l.id} className={`max-w-[85%] whitespace-pre-wrap rounded-xl px-3 py-2 ${l.from === 'visitor' ? 'ml-auto bg-indigo-600 text-white' : 'bg-surface-sunken text-fg'}`}>{l.text}</p>
            ))}
          </div>
          <form className="space-y-2 border-t border-line p-3" onSubmit={(e) => { e.preventDefault(); void send(); }}>
            {error === null ? null : <p role="alert" className="text-xs text-red-700">{error}</p>}
            {token === null ? (
              <div>
                <label htmlFor={`${uid}-name`} className="mb-1 block text-xs font-semibold text-fg">Your name</label>
                <input id={`${uid}-name`} className="min-h-10 w-full rounded-lg border border-line bg-surface px-3 text-sm" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} autoComplete="name" />
              </div>
            ) : null}
            <div aria-hidden className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
              <label>Website<input tabIndex={-1} autoComplete="off" value={trap} onChange={(e) => setTrap(e.target.value)} /></label>
            </div>
            <label htmlFor={`${uid}-text`} className="sr-only">Your message</label>
            <textarea id={`${uid}-text`} className="min-h-16 w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm" value={text} onChange={(e) => setText(e.target.value)} maxLength={1000} placeholder="Write your message" />
            <button type="submit" className="min-h-10 w-full rounded-lg bg-indigo-600 px-3 text-sm font-semibold text-white disabled:opacity-60" disabled={busy || text.trim() === ''}>{busy ? 'Sending…' : 'Send'}</button>
          </form>
        </section>
      ) : (
        <button type="button" className="inline-flex min-h-12 items-center gap-2 rounded-full bg-indigo-600 px-4 text-sm font-semibold text-white shadow-lg" onClick={() => setOpen(true)}>
          <MessageCircle className="h-5 w-5" aria-hidden /> Chat with us
        </button>
      )}
    </div>
  );
}
