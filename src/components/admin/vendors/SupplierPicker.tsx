'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { PageHeader, cardClass } from '@/components/ui/screen-kit';
import type { Choice } from '@/lib/payment-options';

/** Choosing the supplier for the statement report: the choice goes into the address, so a statement can be reloaded and shared. */
export function SupplierPicker({ vendorId }: { vendorId: string | null }) {
  const router = useRouter();
  const [choice, setChoice] = useState<Choice | null>(null);
  return (
    <div className="w-full space-y-5">
      {vendorId === null ? <PageHeader title="Supplier statement" /> : null}
      <section aria-label="Choose the supplier" className={`${cardClass} max-w-xl`}>
        <ChoicePicker
          label="Supplier"
          source="vendors"
          choice={choice}
          onChoice={(c) => {
            setChoice(c);
            if (c !== null) router.push(`/admin/reports/supplier-statement?vendor=${c.id}`);
          }}
          placeholder={vendorId === null ? 'Choose the supplier…' : 'Choose another supplier…'}
        />
      </section>
    </div>
  );
}
