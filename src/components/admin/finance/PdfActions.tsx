'use client';

import { useState } from 'react';
import { buttonClass } from './ui';

/**
 * Shows the PDF in the browser's own viewer, in a new tab, so the person sees the paper it will end up on (its size and shape) and
 * prints it from there. The tab is opened at the click, before the server answers, because a tab opened later is blocked as a pop-up;
 * if the server refuses, the tab is closed again and the words of the refusal are returned.
 */
async function printPdf(inlineUrl: string): Promise<string | null> {
  const tab = window.open('', '_blank');
  const fail = (text: string): string => {
    tab?.close();
    return text;
  };
  const response = await fetch(inlineUrl, { credentials: 'same-origin' });
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: string } | null;
    return fail(body?.error ?? 'The document could not be prepared. Please try again.');
  }
  const url = URL.createObjectURL(await response.blob());
  if (tab === null) {
    window.location.assign(url);
    return null;
  }
  tab.location.replace(url);
  window.setTimeout(() => URL.revokeObjectURL(url), 300_000);
  return null;
}

/**
 * Download and Print for one PDF document served by a finance route (`<url>` downloads, `<url>?inline=1` is for printing).
 * The server decides who may and what is printed; this only asks. `compact` is for table rows and cards.
 */
export function PdfActions({ url, noun, number, compact = false }: { url: string; noun: string; number: string; compact?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const size = compact ? 'min-h-10 px-3 py-2' : '';
  const label = noun.charAt(0).toUpperCase() + noun.slice(1);
  const print = async () => {
    setBusy(true);
    setError(null);
    try {
      setError(await printPdf(`${url}?inline=1`));
    } catch {
      setError('The document could not be prepared. Please check your connection and try again.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <a href={url} download className={`${buttonClass} ${size}`} aria-label={`Download ${noun} ${number} as PDF`}>Download {label}</a>
      <button type="button" className={`${buttonClass} ${size}`} disabled={busy} onClick={() => void print()} aria-label={`Print ${noun} ${number}`}>{busy ? 'Preparing…' : `Print ${label}`}</button>
      {error !== null ? <span role="alert" className="basis-full text-xs text-red-700">{error}</span> : null}
    </span>
  );
}
