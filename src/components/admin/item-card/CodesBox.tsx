'use client';

import { use } from 'react';
import { formatHsCode } from '@/lib/hs-code';
import { KRA_STATUS_WORDS, type ItemCodes } from '@/lib/item-codes';
import { LoadFailed } from '@/components/ui/screen-kit';
import type { Answer } from './boxes';

/**
 * The customs (HS) code of the item and the item codes KRA gave it when it was registered with eTIMS. The HS code is set on the item
 * or its category in the catalog; the KRA code is given by KRA, so neither is edited here.
 */
export function CodesBox({ answer }: { answer: Answer<ItemCodes> }) {
  const result = use(answer);
  if (!result.ok) return <LoadFailed error={result.error} />;
  const { hs, registrations } = result.data;
  return (
    <div className="space-y-4" data-codes>
      <div data-code="hs">
        <p className="text-xs text-fg-muted">HS code</p>
        {hs === null ? (
          <p className="mt-0.5 text-sm text-fg-muted">None set. Add it on the item or on its category.</p>
        ) : (
          <p className="mt-0.5 text-sm text-fg">
            <span className="font-mono text-base font-semibold text-fg-strong">{formatHsCode(hs.code)}</span>
            {hs.categoryName === null ? null : <span className="text-fg-muted"> · from the category {hs.categoryName}</span>}
          </p>
        )}
      </div>
      {registrations.length === 0 ? null : (
        <div>
          <p className="text-xs text-fg-muted">KRA item code</p>
          <ul className="mt-1 divide-y divide-line">
            {registrations.map((r) => (
              <li key={`${r.scope}-${r.branchName ?? ''}`} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 py-2 first:pt-0" data-kra-code={r.code ?? ''}>
                <div className="min-w-0">
                  {r.code === null ? (
                    <p className="text-sm text-fg">{KRA_STATUS_WORDS[r.status]}</p>
                  ) : (
                    <p className="break-all font-mono text-base font-semibold text-fg-strong">{r.code}</p>
                  )}
                  <p className="text-xs text-fg-muted">{r.scope === 'branch' && r.branchName !== null ? `Branch ${r.branchName}` : 'The whole company'}</p>
                  {r.status === 'failed' && r.problem !== null ? <p className="text-xs text-fg-muted">{r.problem}</p> : null}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
