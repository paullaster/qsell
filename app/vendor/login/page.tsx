import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { Suspense } from 'react';
import { auth } from '@/auth';
import { ThemeToggle } from '@/components/theme/ThemeToggle';
import { VendorSignIn } from '@/components/vendor/VendorSignIn';

// The sign-in for suppliers: never indexed, and the only door the vendor portal sends people back to.
export const metadata: Metadata = {
  title: 'Vendor sign-in',
  robots: { index: false, follow: false },
};

export default async function VendorLoginPage() {
  const session = await auth();
  const user = session?.user;
  // Someone already signed in as a vendor goes straight in; a shopper or a member of staff may sign in as a vendor here.
  if (
    user !== undefined &&
    !user.isStaff &&
    typeof user.vendorId === 'string' &&
    user.vendorId !== ''
  )
    redirect('/vendor');
  return (
    <div className="relative flex min-h-dvh flex-col items-center justify-center gap-4 bg-canvas px-4 py-10">
      <div className="absolute top-4 right-4">
        <ThemeToggle />
      </div>
      <Suspense fallback={<div className="text-sm text-fg-muted">Loading…</div>}>
        <VendorSignIn />
      </Suspense>
    </div>
  );
}
