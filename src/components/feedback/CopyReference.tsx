'use client';

import { Check, Copy } from 'lucide-react';
import { useState } from 'react';

/** A short code the person can copy and quote to support. */
export function CopyReference({ reference }: { reference: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        void navigator.clipboard.writeText(reference).then(() => setCopied(true));
      }}
      className="mt-2 inline-flex min-h-10 items-center gap-2 rounded-lg px-2 text-xs text-fg-muted hover:bg-hover focus-visible:outline-2 focus-visible:outline-indigo-500"
    >
      {copied ? <Check className="h-3.5 w-3.5" aria-hidden /> : <Copy className="h-3.5 w-3.5" aria-hidden />}
      <span>Reference {reference}</span>
      <span className="sr-only">{copied ? 'Copied' : 'Copy'}</span>
    </button>
  );
}
