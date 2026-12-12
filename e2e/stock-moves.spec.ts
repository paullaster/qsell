import { expect, test } from '@playwright/test';
import {
  clickUntilVisible,
  noHorizontalScroll,
  noInnerHorizontalScroll,
  noNativeSelect,
  open,
} from './support/page';
import { attemptTag } from './support/vendors';
import { journalledProduct } from './support/stock-fixtures';

const COLUMNS = [
  'Posting date',
  'Document no.',
  'Entry type',
  'Item no.',
  'Quantity',
  'Unit',
  'Stock after',
  'Left to fulfil',
  'Customer',
  'Branch',
  'Location',
  'Unit price',
  'Sales amount',
  'Vehicle no.',
  'Project code',
];

test.describe('stock moves', () => {
  test('is its own menu item, leaves Stock levels without a history tab, and shows each movement with its details', async ({
    page,
  }, testInfo) => {
    test.slow();
    const tag = attemptTag(testInfo.project.name, testInfo.retry);
    const made = journalledProduct(tag, 12);

    // Stock levels no longer carries the history.
    await open(page, '/admin/inventory', /Stock Control/);
    await expect(page.getByRole('button', { name: /Stock Movement History/ })).toHaveCount(0);

    await open(page, '/admin/inventory/moves', 'Stock moves');
    await page.getByRole('searchbox', { name: 'Search' }).fill(made.sku);
    const card = page.locator('li[data-move]').filter({ hasText: made.document });
    await expect(card).toHaveCount(1, { timeout: 60_000 });
    await expect(card).toContainText('Purchase receipt');
    await expect(card).toContainText(made.name);
    await expect(card).toContainText('+12');
    await expect(card).toContainText('Posting date');
    await expect(card).toContainText('Document no.');
    await noNativeSelect(page);
    await noHorizontalScroll(page);
    await noInnerHorizontalScroll(page);

    // On a wide screen the same movements are a table with a column for each detail.
    await page.setViewportSize({ width: 1700, height: 900 });
    const row = page.locator('tr[data-move]').filter({ hasText: made.document });
    await expect(row).toHaveCount(1, { timeout: 30_000 });
    for (const column of COLUMNS)
      await expect(page.getByRole('columnheader', { name: column, exact: true })).toBeVisible();
    await expect(row).toContainText('Purchase receipt');
    await noHorizontalScroll(page);
  });
});
