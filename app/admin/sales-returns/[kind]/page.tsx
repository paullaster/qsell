import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { SalesReturnsClient } from '@/components/admin/sales-returns/SalesReturnsClient';
import { salesReturnsPageAction } from '@/server/domains/returns/sales-returns-actions';
import { SALES_RETURN_KINDS, type SalesReturnKind } from '@/lib/returns/sales-return-kinds';

/** The address names the kind of sale: cash, web or invoices. */
const SLUGS = { cash: 'cash', van: 'van', web: 'web', invoices: 'invoice' } as const satisfies Record<string, SalesReturnKind>;
const kindOf = (slug: string): SalesReturnKind | undefined => (Object.hasOwn(SLUGS, slug) ? SLUGS[slug as keyof typeof SLUGS] : undefined);

export async function generateMetadata({ params }: { params: Promise<{ kind: string }> }): Promise<Metadata> {
  const kind = kindOf((await params).kind);
  return { title: kind === undefined ? 'Returns' : SALES_RETURN_KINDS[kind].title };
}

export default async function SalesReturnsPage({ params }: { params: Promise<{ kind: string }> }) {
  const kind = kindOf((await params).kind);
  if (kind === undefined) notFound();
  // The first page loads while the screen is drawn; the list reads it with use() inside Suspense.
  return <SalesReturnsClient kind={kind} firstPromise={salesReturnsPageAction({ kind })} />;
}
