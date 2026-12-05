import { expect, test } from '@playwright/test';
import { pick } from './support/quotes';
import { attemptTag, makeRfq, makeVendor } from './support/vendors';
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

  test('takes a barcode for the item, refuses a mistyped one, and lets it go again', async ({ page }, testInfo) => {
    test.slow();
    // Each project adds its own code, so the two do not meet on the one the database keeps.
    const good = testInfo.project.name === 'phone' ? '036000291452' : '4006381333931';
    await open(page, '/admin/products', 'Product Catalog Master');
    const link = page.getByRole('link', { name: 'Open the item card of Card tea 250g' });
    await clickUntilVisible(link, page.getByRole('heading', { name: 'Card tea 250g', level: 2 }));
    const box = page.locator('[data-box="ic-barcodes"]');
    await expect(box).toContainText('This item has no barcode yet', { timeout: 60_000 });
    await noNativeSelect(page);

    const field = box.getByLabel('Barcode', { exact: true });
    const add = box.getByRole('button', { name: 'Add barcode' });
    // A wrong last digit is a typing slip: it is refused in words, and nothing is kept.
    await expect(async () => {
      await field.fill(`${good.slice(0, -1)}9`);
      await add.click();
      await expect(box.getByRole('alert')).toContainText('last digit looks wrong', { timeout: 4000 });
    }).toPass({ timeout: 60_000 });
    await expect(box).toContainText('This item has no barcode yet');

    await field.fill(good);
    await add.click();
    const row = box.locator(`[data-barcode="${good}"]`);
    await expect(row).toBeVisible({ timeout: 30_000 });
    await expect(row).toContainText('Main');
    await expect(row).toContainText(good.length === 13 ? 'EAN-13' : 'UPC-A');
    await noHorizontalScroll(page);
    await noInnerHorizontalScroll(page);

    // The same code on the same item is refused, not added twice.
    await field.fill(good);
    await add.click();
    await expect(box.getByRole('alert')).toContainText('already has that barcode');

    // The product list finds the item by the barcode typed into its search box, though no name or SKU contains it.
    await open(page, '/admin/products', 'Product Catalog Master');
    await page.getByPlaceholder('Search by SKU, title or barcode...').fill(good);
    await expect(page.getByRole('link', { name: 'Open the item card of Card tea 250g' }).first()).toBeVisible({ timeout: 30_000 });
    await page.getByRole('link', { name: 'Open the item card of Card tea 250g' }).first().click();
    await expect(page.getByRole('heading', { name: 'Card tea 250g', level: 2 })).toBeVisible({ timeout: 60_000 });
    await expect(page.locator(`[data-barcode="${good}"]`)).toBeVisible({ timeout: 60_000 });

    await row.getByRole('button', { name: `Remove barcode ${good}` }).click();
    await row.getByRole('button', { name: `Confirm: Remove barcode ${good}` }).click();
    await expect(row).toHaveCount(0, { timeout: 30_000 });
    await expect(box).toContainText('This item has no barcode yet');
  });

  test('sets when the item is reordered and who it is bought from, and the reorder list says so', async ({ page }, testInfo) => {
    test.slow();
    // Each project names its own vendor, so the two do not meet on the one vendor line an item can hold.
    const vendor = testInfo.project.name === 'phone' ? 'E2E Vendor Bravo' : 'E2E Vendor Alpha';
    const code = testInfo.project.name === 'phone' ? 'TEA-PH-250' : 'TEA-DT-250';
    await open(page, '/admin/products', 'Product Catalog Master');
    const link = page.getByRole('link', { name: 'Open the item card of Card tea 250g' });
    await clickUntilVisible(link, page.getByRole('heading', { name: 'Card tea 250g', level: 2 }));
    const box = page.locator('[data-box="ic-replenishment"]');
    await expect(box.getByLabel('Reorder point').first()).toBeVisible({ timeout: 60_000 });
    await noNativeSelect(page);

    const item = box.locator('[data-numbers="This item"]');
    await item.getByLabel('Reorder point').fill('100');
    await item.getByLabel('Most to hold').fill('50');
    await item.getByRole('button', { name: 'Save' }).click();
    await expect(item.getByRole('alert')).toContainText('maximum cannot be below the reorder point');

    await item.getByLabel('Most to hold').fill('200');
    await item.getByLabel('Lead time (days)').fill('6');
    await item.getByRole('button', { name: 'Save' }).click();
    await expect(item.getByText('Saved.')).toBeVisible({ timeout: 30_000 });

    const add = box.getByRole('form', { name: 'Add a vendor' });
    await pick(page, add.getByRole('combobox', { name: 'Vendor' }), vendor.slice(-5), new RegExp(vendor));
    await add.getByLabel("The vendor's code for this item").fill(code);
    await add.getByLabel('Last cost per unit').fill('95');
    await add.getByRole('button', { name: 'Add vendor' }).click();
    const row = box.locator(`[data-item-vendor="${vendor}"]`);
    await expect(row).toBeVisible({ timeout: 30_000 });
    await expect(row).toContainText(`Code ${code}`);
    await noHorizontalScroll(page);
    await noInnerHorizontalScroll(page);

    // 40 on hand against a point of 100: the item is on the list, with how many to order.
    await open(page, '/admin/inventory/reorder', 'Items to reorder');
    const line = page.locator('[data-reorder]:visible', { hasText: 'Card tea 250g' }).first();
    await expect(line).toBeVisible({ timeout: 60_000 });
    await expect(line).toContainText('160');
    await noHorizontalScroll(page);
    await noInnerHorizontalScroll(page);

    // The list becomes a draft order to the preferred vendor, in the category chosen.
    const tag = attemptTag(testInfo.project.name, testInfo.retry);
    const cat = makeRfq(tag, [makeVendor(tag, 'approved').vendorId], 'category');
    await page.locator('[data-reorder]:visible', { hasText: 'Card tea 250g' }).first().getByRole('checkbox').check();
    await pick(page, page.getByRole('combobox', { name: 'Category of the orders' }), cat.categoryName.slice(-10), new RegExp(cat.categoryName));
    await page.getByRole('button', { name: /Make draft orders \(1\)/ }).click();
    const drafts = page.locator('[data-drafts]');
    // The preferred vendor is the first one added to the item, which the other browser project may have done: either way an order is
    // made, or the item is left out because that vendor already has a draft for it, and the screen says which.
    await expect(drafts).toContainText(/Draft order to E2E Vendor|Already on a draft order/, { timeout: 30_000 });
    await noHorizontalScroll(page);
  });

  test('lists the documents of the item in a tab of its own', async ({ page }) => {
    test.slow();
    await open(page, '/admin/products', 'Product Catalog Master');
    const link = page.getByRole('link', { name: 'Open the item card of Card tea 250g' });
    await clickUntilVisible(link, page.getByRole('heading', { name: 'Card tea 250g', level: 2 }));
    await clickUntilVisible(page.getByRole('tab', { name: 'Documents' }), page.getByRole('tabpanel'));
    // The item was received by the stock ledger and sold on no order, so the tab says so rather than staying blank; when the reorder
    // test ran first it has made a draft purchase order, which the tab lists.
    await expect(page.locator('[data-tab="documents"]')).toContainText(/This item is on no document yet|Purchase order/, { timeout: 60_000 });
    await noHorizontalScroll(page);
    await noInnerHorizontalScroll(page);
  });

  test('gives the item a posting group and takes it back to the default', async ({ page }) => {
    test.slow();
    await open(page, '/admin/products', 'Product Catalog Master');
    const link = page.getByRole('link', { name: 'Open the item card of Card tea 250g' });
    await clickUntilVisible(link, page.getByRole('heading', { name: 'Card tea 250g', level: 2 }));
    const box = page.locator('[data-box="ic-posting"]');
    await expect(box).toContainText('default group', { timeout: 60_000 });
    await noNativeSelect(page);

    await pick(page, box.getByRole('combobox', { name: 'Posting group' }), 'Goods', /Goods/);
    await expect(box).toContainText('Posts under Goods', { timeout: 30_000 });
    await expect(box.getByText('Saved.')).toBeVisible();
    await noHorizontalScroll(page);
    await noInnerHorizontalScroll(page);

    await box.getByRole('button', { name: 'Use the default posting group' }).click();
    await box.getByRole('button', { name: 'Confirm: Use the default posting group' }).click();
    await expect(box).toContainText('default group', { timeout: 30_000 });
    await expect(box).not.toContainText('Posts under Goods');
  });

  test('makes a code of the shop\'s own and prints labels with its bars', async ({ page }) => {
    test.slow();
    await open(page, '/admin/products', 'Product Catalog Master');
    const link = page.getByRole('link', { name: 'Open the item card of Card tea 250g' });
    await clickUntilVisible(link, page.getByRole('heading', { name: 'Card tea 250g', level: 2 }));
    const box = page.locator('[data-box="ic-barcodes"]');
    await expect(box.getByRole('button', { name: 'Make a code for me' })).toBeVisible({ timeout: 60_000 });
    await box.getByRole('button', { name: 'Make a code for me' }).click();
    const made = box.locator('[data-barcode^="20"]').first();
    await expect(made).toBeVisible({ timeout: 30_000 });
    await expect(made).toContainText('EAN-13');
    const code = (await made.getAttribute('data-barcode')) ?? '';
    expect(code).toMatch(/^20\d{11}$/);

    await box.getByRole('link', { name: 'Print labels' }).click();
    await expect(page.getByRole('heading', { name: 'Labels for Card tea 250g', level: 2 })).toBeVisible({ timeout: 60_000 });
    const sheet = page.locator('[data-label-sheet]');
    await expect(sheet.locator('[data-label]')).toHaveCount(24);
    await expect(sheet.locator('svg').first()).toBeVisible();
    await expect(sheet.locator('[data-label]').first()).toContainText(code);
    await page.getByLabel('How many').fill('3');
    await expect(sheet.locator('[data-label]')).toHaveCount(3);
    await noHorizontalScroll(page);
    await noInnerHorizontalScroll(page);

    // Put the item back as it was found.
    await page.getByRole('link', { name: 'Back to the item' }).click();
    const row = page.locator(`[data-barcode="${code}"]`);
    await expect(row).toBeVisible({ timeout: 60_000 });
    await row.getByRole('button', { name: `Remove barcode ${code}` }).click();
    await row.getByRole('button', { name: `Confirm: Remove barcode ${code}` }).click();
    await expect(row).toHaveCount(0, { timeout: 30_000 });
  });
});
