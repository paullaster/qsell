'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { useProductUpdated } from '@/components/admin/product-updated';
import { BatchesBox, BinsBox, Box, CostBox, CoverageBox, HeaderBox, LocationsBox, OnOrderBox } from './boxes';
import { MovementsTab } from './MovementsTab';
import { TransitBox } from './TransitBox';
import { BarcodesBox } from './BarcodesBox';
import { DocumentsTab } from './DocumentsTab';
import { ReplenishmentBox } from './ReplenishmentBox';
import { PostingBox } from './PostingBox';
import { PricesBox } from './PricesBox';
import { CodesBox } from './CodesBox';
import { UnitPricesBox } from './UnitPricesBox';
import { startItemCardReads, type ItemCardAccess, type ItemCardAnswers } from './reads';

type Tab = 'overview' | 'movements' | 'documents' | 'bins';

export function ItemCardClient({
  productId,
  initial,
  access,
  today,
}: {
  productId: string;
  initial: ItemCardAnswers;
  access: ItemCardAccess;
  /** Today in the business's time zone, from the server: the card does not read the clock itself. */
  today: string;
}) {
  const [answers, setAnswers] = useState(initial);
  const [tab, setTab] = useState<Tab>('overview');
  // After the item is saved in the edit window over this page, read every box again. The window sits at the item's own address, and the
  // server cannot answer from there while this page is still drawn underneath, so the reads wait until the window has closed.
  const pathname = usePathname();
  const onCard = pathname.endsWith('/card');
  const saved = useRef(false);
  const readAgain = useCallback(() => setAnswers(startItemCardReads(productId, access)), [productId, access]);
  const refresh = useCallback(
    (id: string) => {
      if (id !== productId) return;
      if (onCard) readAgain();
      else saved.current = true;
    },
    [productId, onCard, readAgain],
  );
  useEffect(() => {
    if (onCard && saved.current) {
      saved.current = false;
      readAgain();
    }
  }, [onCard, readAgain]);
  useProductUpdated(refresh);

  const tabs: { id: Tab; label: string }[] = [
    { id: 'overview', label: 'Overview' },
    { id: 'movements', label: 'Movements' },
    { id: 'documents', label: 'Documents' },
    ...(access.bins ? [{ id: 'bins' as const, label: 'Bins' }] : []),
  ];

  return (
    <div className="w-full space-y-4" data-screen="item-card">
      <HeaderBox answer={answers.header} canEdit={access.edit} />
      <div role="tablist" aria-label="Item card sections" className="flex gap-1 overflow-x-auto border-b border-line">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            id={`ic-tab-${t.id}`}
            aria-selected={tab === t.id}
            aria-controls={`ic-panel-${t.id}`}
            onClick={() => setTab(t.id)}
            className={`min-h-10 shrink-0 border-b-2 px-3 text-sm font-medium ${tab === t.id ? 'border-indigo-600 text-fg-strong' : 'border-transparent text-fg-muted hover:text-fg'}`}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`ic-panel-${tab}`} aria-labelledby={`ic-tab-${tab}`}>
        {tab === 'overview' ? (
          <div className="space-y-4">
            <Box id="ic-prices" title="Prices" note="What the item sells for, the price the pricing engine starts from, and what it costs.">
              <PricesBox answer={answers.prices} />
            </Box>
            <Box id="ic-codes" title="Customs and tax codes">
              <CodesBox answer={answers.codes} />
            </Box>
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="space-y-4">
              <Box id="ic-locations" title="Stock at each place" note="Available is on hand less what is promised and what sits where it cannot be sold.">
                <LocationsBox answer={answers.locations} />
              </Box>
              <Box id="ic-transit" title="On its way" note="Stock sent on a transfer and not yet received. It is owned, but it is at no place.">
                <TransitBox productId={productId} transit={answers.transit} header={answers.header} today={today} />
              </Box>
              <Box id="ic-batches" title="Batches">
                <BatchesBox answer={answers.batches} today={today} />
              </Box>
            </div>
            <div className="space-y-4">
              <Box id="ic-barcodes" title="Barcodes" note="A code belongs to one item. A scan of it finds the item in the till, in receiving and in counts.">
                <BarcodesBox productId={productId} answer={answers.barcodes} unitsAnswer={answers.units} canManage={access.barcodes} />
              </Box>
              <Box id="ic-replenishment" title="Reordering and vendors" note="The item is due for ordering when what can be sold plus what is already on order falls to the reorder point.">
                <ReplenishmentBox productId={productId} answer={answers.replenishment} canManage={access.replenishment} />
              </Box>
              <Box id="ic-onorder" title="On order from vendors">
                <OnOrderBox answer={answers.onOrder} />
              </Box>
              <Box id="ic-unit-prices" title="Units and prices" note="What one carton, pack or other unit of this item costs.">
                <UnitPricesBox productId={productId} answer={answers.unitPrices} canSet={access.unitPrices} canEdit={access.edit} canChooseBreaks={access.discounts} />
              </Box>
              <Box id="ic-posting" title="Posting group" note="Which accounts this item's sales, returns, stock and cost of sales go to in the books.">
                <PostingBox productId={productId} answer={answers.posting} canEdit={access.posting} />
              </Box>
              {answers.cost === null ? null : (
                <Box id="ic-cost" title="Cost" note="Costed by one average for the whole company, updated when goods are received.">
                  <CostBox answer={answers.cost} />
                </Box>
              )}
              <Box id="ic-coverage" title="Prices and discounts">
                <CoverageBox answer={answers.coverage} canManage={access.discounts} productId={productId} />
              </Box>
            </div>
            </div>
          </div>
        ) : null}
        {tab === 'movements' ? (
          <Box id="ic-movements" title="Movements" note="Every change to this item's stock, newest first.">
            <MovementsTab productId={productId} />
          </Box>
        ) : null}
        {tab === 'documents' ? (
          <Box id="ic-documents" title="Documents" note="Orders, quotes, purchase orders, transfers, counts, credit notes, deliveries and returns to vendors that carry this item, newest first.">
            <DocumentsTab productId={productId} />
          </Box>
        ) : null}
        {tab === 'bins' && answers.bins !== null ? (
          <Box id="ic-bins" title="Bins holding this item">
            <BinsBox answer={answers.bins} />
          </Box>
        ) : null}
      </div>
    </div>
  );
}
