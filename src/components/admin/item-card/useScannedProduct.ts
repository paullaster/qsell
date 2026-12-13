'use client';

import { useEffect, useState } from 'react';
import { findItemByCodeAction } from '@/server/domains/item-card/actions';
import { MAX_BARCODE_LENGTH, normaliseCode } from '@/lib/barcodes';

/**
 * The item a barcode typed or scanned into a search box stands for, so a list that filters on names can also show that item. Asks the
 * server once the person has stopped typing, and only for text that could be a barcode. Returns the item's id, or null.
 */
export function useScannedProduct(search: string): string | null {
  const code = normaliseCode(search);
  const looksLikeCode = code.length >= 6 && code.length <= MAX_BARCODE_LENGTH && /^[A-Z0-9._/-]+$/.test(code);
  const [found, setFound] = useState<{ code: string; productId: string | null } | null>(null);

  useEffect(() => {
    if (!looksLikeCode) return;
    let stale = false;
    const timer = setTimeout(() => {
      void findItemByCodeAction(code).then((res) => {
        if (!stale) setFound({ code, productId: res.ok ? (res.data?.productId ?? null) : null });
      });
    }, 300);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [code, looksLikeCode]);

  return looksLikeCode && found?.code === code ? found.productId : null;
}
