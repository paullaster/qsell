// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { buildCatalogueIndex, type CatalogueProduct } from '@/lib/catalogue-entry';
import { CataloguePicker } from './CataloguePicker';

vi.mock('@/components/ui/autocomplete/ChoicePicker', () => ({
  ChoicePicker: (props: {
    label: string;
    choice: { label: string } | null;
    onChoice: (c: { id: string; label: string; meta: Record<string, string> }) => void;
  }) => (
    <button
      type="button"
      aria-label={props.label}
      onClick={() =>
        props.onChoice({ id: 'u-ctn', label: 'CTN · Carton', meta: { code: 'CTN', qtyPerUnit: '12' } })
      }
    >
      {props.choice?.label}
    </button>
  ),
}));

const product = {
  id: 'p1',
  sku: 'SKU1',
  stockCode: 'S1',
  name: 'Unga',
  category: 'Flour',
  brand: null,
  isSellable: true,
  inventoryKind: 'inventory',
  price: 100,
  costPrice: 60,
  taxRate: 16,
  isTaxInclusive: false,
  stockQuantity: 50,
  reservedQuantity: 0,
  imageUrl: null,
  baseUnitId: 'u-pc',
  baseUnitCode: 'PC',
  baseUnitName: 'Piece',
} as unknown as CatalogueProduct;

const open = (withUnits: boolean, onAdd = vi.fn(), heldLines?: (id: string) => { quantity: number; unit: { id: string; code: string; perUnit: number } | null }[]) => {
  render(
    <CataloguePicker
      index={buildCatalogueIndex([product])}
      currency="KES"
      destination="the quote"
      title="Product catalogue"
      withUnits={withUnits}
      priceHint=""
      quantityHere={(id) => (heldLines === undefined ? null : heldLines(id).reduce((n, h) => n + h.quantity, 0) || null)}
      {...(heldLines === undefined ? {} : { heldLines })}
      onAdd={onAdd}
      onClose={() => undefined}
    />,
  );
  return onAdd;
};

describe('CataloguePicker units', () => {
  afterEach(cleanup);

  it('lets the unit be chosen and adds the item in it', () => {
    const onAdd = open(true);
    fireEvent.click(screen.getByRole('button', { name: 'Unit of Unga' }));
    expect(screen.getByPlaceholderText('1200')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Add Unga' }));
    expect(onAdd).toHaveBeenCalledWith([
      expect.objectContaining({
        productId: 'p1',
        unit: { id: 'u-ctn', code: 'CTN', perUnit: 12 },
      }),
    ]);
  });

  it('shows only the base unit where lines cannot hold another', () => {
    open(false);
    expect(screen.queryByRole('button', { name: 'Unit of Unga' })).toBeNull();
    expect(screen.getByText('PC')).toBeTruthy();
  });

  it('shows an item the document already holds in the unit it is held in, and starts the entry in that unit', () => {
    const carton = { id: 'u-ctn', code: 'CTN', perUnit: 12 };
    const onAdd = open(true, vi.fn(), () => [{ quantity: 2, unit: carton }, { quantity: 5, unit: null }]);
    expect(screen.getByText('Already here: 2 CTN, 5 PC')).toBeTruthy();
    // The unit box already says CTN, and adding goes in that unit without choosing it again.
    expect(screen.getByRole('button', { name: 'Unit of Unga' }).textContent).toBe('CTN');
    fireEvent.click(screen.getByRole('button', { name: 'Add Unga' }));
    expect(onAdd).toHaveBeenCalledWith([expect.objectContaining({ productId: 'p1', unit: carton })]);
  });

  it('starts in the base unit when the document holds the item only in that', () => {
    open(true, vi.fn(), () => [{ quantity: 3, unit: null }]);
    expect(screen.getByText('Already here: 3 PC')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Unit of Unga' }).textContent).toBe('PC');
  });
});
