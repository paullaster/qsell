'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { SalesOrderEditor, type EditorVariant } from '@/components/admin/sales-orders/SalesOrderEditor';
import { PageHeader, buttonClass } from '@/components/ui/screen-kit';
import { REGISTER_WORDS } from '@/lib/selling-register';
import { listAfterPlacing } from '@/lib/selling-placed';

/** What each dedicated screen says about its document: the one line that tells what it is for. */
const INTRO: Record<EditorVariant, string> = {
  sales_order: 'An order for a customer, for now or for later. The customer\'s credit and the company\'s settings are applied when you place it.',
  credit_sale: 'A sale to a customer\'s account, invoiced at once. Their credit limit and days are applied when you place it.',
  sales_invoice: 'A sale invoiced straight away, with no order before it. The invoice takes its number when you issue it.',
};

/**
 * The screen for making one new sales order, credit sale or sales invoice, and nothing else. When it is placed the person goes to the list,
 * where the newest document is first; backing out goes there too.
 */
export function NewSellingDocument({ kind }: { kind: EditorVariant }) {
  const router = useRouter();
  const word = REGISTER_WORDS[kind];
  return (
    <div className="w-full space-y-5">
      <PageHeader
        title={word.newLabel}
        intro={INTRO[kind]}
        actions={
          <Link href={word.listPath} className={`${buttonClass} gap-1.5`}>
            <ArrowLeft className="size-4" aria-hidden />
            All {word.many}
          </Link>
        }
      />
      <SalesOrderEditor
        variant={kind}
        layout="page"
        onCancel={() => router.push(word.listPath)}
        onPlaced={(note) => router.push(listAfterPlacing(kind, note))}
      />
    </div>
  );
}
