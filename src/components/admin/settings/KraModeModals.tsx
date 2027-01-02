'use client';

import { LiveRegion } from '@/components/feedback/LiveRegion';
import { Suspense } from 'react';
import { useRouter } from 'next/navigation';
import type { kraBranchesPageAction, kraCompanyAction } from '@/server/domains/kra/actions';
import { RouteModal } from '@/components/admin/RouteModal';
import { KraBranchModesClient, KraCompanyModeClient } from './KraModeClients';


/*
 * Intercepted versions of the Company Mode and Branch Modes screens, opened from the eTIMS
 * items page. The save actions revalidate the KRA settings paths, so the page behind the
 * dialog already shows the new state by the time it closes.
 */

const loading = (what: string) => (
  <LiveRegion as="p" kind="status" className="text-sm text-fg-muted">
    Loading {what}…
  </LiveRegion>
);

export function CompanyModeModal({ companyPromise }: { companyPromise: ReturnType<typeof kraCompanyAction> }) {
  const router = useRouter();
  const close = () => router.back();
  return (
    <RouteModal title="Company mode" onClose={close}>
      <Suspense fallback={loading('the company mode')}>
        <KraCompanyModeClient embedded companyPromise={companyPromise} onSaved={close} />
      </Suspense>
    </RouteModal>
  );
}

export function BranchModesModal({ companyPromise, firstPage }: { companyPromise: ReturnType<typeof kraCompanyAction>; firstPage: ReturnType<typeof kraBranchesPageAction> }) {
  const router = useRouter();
  return (
    // Stays open after a save: there can be several branches to configure.
    <RouteModal title="Branch modes" onClose={() => router.back()}>
      <Suspense fallback={loading('the branch modes')}>
        <KraBranchModesClient embedded companyPromise={companyPromise} firstPage={firstPage} />
      </Suspense>
    </RouteModal>
  );
}
