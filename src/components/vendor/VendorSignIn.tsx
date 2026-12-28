'use client';

import React, { useState, useTransition } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { ArrowRight, Building2, ShieldCheck } from 'lucide-react';
import { resendVerificationEmailAction, vendorLoginAction } from '@/server/domains/auth/actions';
import { PasswordInput } from '@/components/auth/PasswordInput';
import { fieldClass, primaryClass } from '@/components/ui/screen-kit';

/** Where a vendor goes after signing in: only inside the portal, whatever the address asked for. */
const insidePortal = (to: string | null): string =>
  to !== null && to.startsWith('/vendor') && !to.startsWith('//') && !to.startsWith('/vendor/login')
    ? to
    : '/vendor';

/**
 * The vendor portal's own sign-in. It is the door the portal's sign out, a reset password and an invitation all lead back to, so a supplier
 * never lands on the shop's sign-in by accident, and an account that does not belong to a vendor business is told so instead of being let in.
 */
export function VendorSignIn() {
  const search = useSearchParams();
  const destination = insidePortal(search.get('callbackUrl'));
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [needsVerification, setNeedsVerification] = useState(false);
  const [pending, startTransition] = useTransition();

  const onSubmit = (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    startTransition(async () => {
      setError(null);
      setNeedsVerification(false);
      try {
        const res = await vendorLoginAction({ email: email.trim().toLowerCase(), password });
        if (!res.ok) {
          setError(res.error);
          setNeedsVerification(res.code === 'EMAIL_NOT_VERIFIED');
          return;
        }
        // A full navigation: the session changed for the whole app.
        window.location.assign(
          res.mustChangePassword
            ? `/change-password?callbackUrl=${encodeURIComponent(destination)}`
            : destination,
        );
      } catch {
        setError('We couldn’t sign you in right now. Check your connection and try again.');
      }
    });
  };

  return (
    <div className="mx-auto w-full max-w-md space-y-4">
      <div className="flex items-center gap-3 px-1">
        <span
          className="flex size-11 items-center justify-center rounded-xl bg-indigo-600 text-white"
          aria-hidden
        >
          <Building2 className="size-6" />
        </span>
        <div>
          <p className="text-sm font-semibold text-fg-muted">Vendor portal</p>
          <h1 className="text-2xl font-bold text-fg-strong">Sign in to your business</h1>
        </div>
      </div>
      <form
        onSubmit={onSubmit}
        className="space-y-4 rounded-2xl border border-line bg-surface-raised p-6"
        aria-label="Vendor sign-in"
      >
        <p className="text-sm text-fg-muted">
          Requests for quotation, orders, invoices and payments from the businesses you supply, and
          your company profile.
        </p>
        <div className="space-y-1">
          <label htmlFor="vendor-email" className="text-xs font-semibold text-fg">
            Email address
          </label>
          <input
            id="vendor-email"
            name="email"
            type="email"
            required
            inputMode="email"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            autoComplete="email"
            enterKeyHint="next"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className={`${fieldClass} h-12`}
          />
        </div>
        <div className="space-y-1">
          <div className="flex items-baseline justify-between gap-2">
            <label htmlFor="vendor-password" className="text-xs font-semibold text-fg">
              Password
            </label>
            <Link
              href="/forgot-password?from=vendor"
              className="text-xs font-medium text-indigo-600 underline-offset-2 hover:underline dark:text-indigo-300"
            >
              Forgot password?
            </Link>
          </div>
          <PasswordInput
            id="vendor-password"
            name="password"
            required
            autoComplete="current-password"
            enterKeyHint="go"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </div>
        {search.get('confirmed') === '1' && error === null ? (
          <p role="status" className="rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
            Your email is confirmed. Sign in with the password you chose.
          </p>
        ) : null}
        {error === null ? null : (
          <p
            className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800"
            role="alert"
          >
            {error}
          </p>
        )}
        {needsVerification ? <ResendVerification email={email} /> : null}
        <button type="submit" disabled={pending} className={`${primaryClass} min-h-12 w-full`}>
          {pending ? 'Please wait…' : 'Sign in'}
        </button>
        <div className="space-y-2 border-t border-line pt-4 text-center text-sm">
          <p className="text-fg-muted">New supplier?</p>
          <Link
            href="/vendor/register"
            className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border-2 border-indigo-600 bg-indigo-600/10 px-4 text-sm font-bold text-indigo-700 hover:bg-indigo-600/20 dark:text-indigo-200"
          >
            Register your business
            <ArrowRight className="size-4" aria-hidden />
          </Link>
          <p className="pt-1 text-xs text-fg-muted">
            Invited by a buyer? Open the invitation link in your email.
          </p>
        </div>
      </form>
      <p className="flex items-center justify-center gap-1.5 text-xs text-fg-muted">
        <ShieldCheck className="size-3.5" aria-hidden />
        Shopping instead?{' '}
        <Link href="/login" className="font-medium text-fg-strong underline underline-offset-2">
          Go to the shop sign-in
        </Link>
      </p>
    </div>
  );
}

function ResendVerification({ email }: { email: string }) {
  const [state, setState] = useState<'idle' | 'sent' | 'error'>('idle');
  const [pending, startTransition] = useTransition();
  const send = () =>
    startTransition(async () => {
      const r = await resendVerificationEmailAction({ email });
      setState(r.ok ? 'sent' : 'error');
    });
  return (
    <div className="space-y-2 text-sm">
      {state === 'sent' ? (
        <p role="status" className="text-fg-muted">
          If an account exists for that address, a new link is on its way.
        </p>
      ) : (
        <button
          type="button"
          onClick={send}
          disabled={pending || email.trim() === ''}
          className="font-medium text-indigo-600 underline underline-offset-2 dark:text-indigo-300"
        >
          Send the confirmation link again
        </button>
      )}
      {state === 'error' ? (
        <p role="alert" className="text-red-700">
          We couldn’t send it. Please try again.
        </p>
      ) : null}
    </div>
  );
}
