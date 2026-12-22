'use client';

import { useRouter } from 'next/navigation';
import { RouteModal } from '@/components/admin/RouteModal';
import { cardClass } from '@/components/ui/screen-kit';
import { FloatCreateForm } from './FloatCreateForm';

/** The new-float window over the list, or the same form as a page of its own. A saved float opens on its own screen. */
export function FloatCreateModal({ presentation }: { presentation: 'intercepted' | 'page' }) {
  const router = useRouter();
  const close = () => {
    if (presentation === 'intercepted') router.back();
    else router.push('/admin/petty-cash');
  };
  const form = (
    <FloatCreateForm
      onCancel={close}
      onSaved={(id) => {
        router.push(`/admin/petty-cash/${id}`);
        router.refresh();
      }}
    />
  );
  if (presentation === 'intercepted') {
    return (
      <RouteModal title="New float" onClose={close} wide>
        <p className="mb-3 text-xs text-fg-muted">Each float has one person looking after it, limits, and a level it is topped back up to.</p>
        {form}
      </RouteModal>
    );
  }
  return (
    <div className={`${cardClass} w-full space-y-3`}>
      <h2 className="text-lg font-bold text-fg-strong">New float</h2>
      <p className="text-sm text-fg-muted">Each float has one person looking after it, limits, and a level it is topped back up to.</p>
      {form}
    </div>
  );
}
