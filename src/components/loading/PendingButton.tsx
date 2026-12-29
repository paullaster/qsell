'use client';

import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { Spinner } from './Spinner';

/** The button that started an action: while the action runs it shows a spinner, says what is happening and cannot be pressed twice. */
export function PendingButton({ pending, pendingLabel, children, disabled, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { pending: boolean; pendingLabel?: string; children: ReactNode }) {
  return (
    <button {...rest} type={rest.type ?? 'button'} disabled={disabled === true || pending} aria-busy={pending}>
      {pending ? (
        <span className="inline-flex items-center gap-2">
          <Spinner />
          {pendingLabel ?? children}
        </span>
      ) : (
        children
      )}
    </button>
  );
}
