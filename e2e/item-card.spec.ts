import { expect, test } from '@playwright/test';
import { clickUntilVisible, noHorizontalScroll, noInnerHorizontalScroll, noNativeSelect, open } from './support/page';

test.describe('the item card', () => {
  test('opens from the product list and shows the stock, the cost and the prices of one item', async ({ page }) => {
    test.slow();
    await open(page, '/admin/products', 'Product Catalog Master');
    const link = page.getByRole('link', { name: 'Open the item card of Card tea 250g' });
    await clickUntilVisible(link, page.getByRole('heading', { name: 'Card tea 250g', level: 2 }));
    await expect(page).toHaveURL(/\/admin\/products\/.+\/card$/);

    await noNativeSelect(page);
    await noHorizontalScroll(page);
    await noInnerHorizontalScroll(page);

    // The four figures people look at first.
    const header = page.locator('header').filter({ hasText: 'Card tea 250g' });
    await expect(header.locator('dt', { hasText: 'On hand' }).locator('xpath=following-sibling::dd[1]')).toHaveText('40', { timeout: 60_000 });
    await expect(header.locator('dt', { hasText: 'Available' }).locator('xpath=following-sibling::dd[1]')).toHaveText('40');

    // Stock at the place it was received, and the cost it came in at.
    const places = page.locator('[data-box="ic-locations"]');
    await expect(places.locator('[data-location]:visible').first()).toBeVisible();
    await expect(places).toContainText('40');
    await expect(page.locator('[data-box="ic-cost"]')).toContainText('Last receipt', { timeout: 60_000 });
    await expect(page.locator('[data-box="ic-onorder"]')).toContainText('Nothing is on order');
    await expect(page.locator('[data-box="ic-coverage"]')).toContainText('It is on no price list');
  });

  test('lists the movements of the item, newest first, in a tab of its own', async ({ page }) => {
    test.slow();
    await open(page, '/admin/products', 'Product Catalog Master');
    const link = page.getByRole('link', { name: 'Open the item card of Card tea 250g' });
    await clickUntilVisible(link, page.getByRole('heading', { name: 'Card tea 250g', level: 2 }));
    await clickUntilVisible(page.getByRole('tab', { name: 'Movements' }), page.getByRole('tabpanel'));
    const list = page.getByRole('list', { name: 'Stock movements of this item' });
    await expect(list.locator('[data-movement]').first()).toContainText('Goods received', { timeout: 60_000 });
    await expect(list.locator('[data-movement]').first()).toContainText('+40');
    await noHorizontalScroll(page);
  });

  test('says an item that is not there is not there', async ({ page }) => {
    test.slow();
    const response = await page.goto('/admin/products/prod_nobody_here/card').catch(() => null);
    expect(response).not.toBeNull();
    await expect(page.getByText(/could not be found|not found|404/i).first()).toBeVisible({ timeout: 60_000 });
  });
});
