import { expect, test } from '@playwright/test';
import { noHorizontalScroll, noInnerHorizontalScroll, noNativeSelect, open } from './support/page';
import { attemptTag, makePo, makeVendor } from './support/vendors';

test.describe('where a delivery starts', () => {
  test('the orders waiting for goods are listed, found by number, and one opens the receiving form', async ({ page }, testInfo) => {
    test.slow();
    const tag = attemptTag(testInfo.project.name, testInfo.retry);
    const vendor = makeVendor(tag, 'approved');
    const po = makePo(tag, vendor.vendorId, 'stocked');
    await open(page, '/admin/vendors/receipts/new', 'Receive goods');
    await noNativeSelect(page);
    await page.getByRole('searchbox', { name: 'Search orders' }).fill(po.number ?? '');
    const order = page.locator(`[data-order="${po.number ?? ''}"]`);
    await expect(order).toBeVisible({ timeout: 60_000 });
    await expect(order).toContainText('10.000 still to come');
    await noHorizontalScroll(page);
    await noInnerHorizontalScroll(page);
    await order.getByRole('link', { name: /Receive goods on order/ }).click();
    await expect(page.getByRole('heading', { name: 'New received goods note', level: 2 })).toBeVisible({ timeout: 60_000 });
  });

  test('coming from an item shows only the orders that still expect it, and an item nobody expects says so', async ({ page }, testInfo) => {
    test.slow();
    const tag = attemptTag(testInfo.project.name, testInfo.retry);
    const vendor = makeVendor(tag, 'approved');
    const po = makePo(tag, vendor.vendorId, 'stocked');
    await open(page, `/admin/vendors/receipts/new?item=${po.productId ?? ''}`, 'Receive goods');
    await expect(page.getByText(`Orders that still expect ${po.productName ?? ''}.`)).toBeVisible({ timeout: 60_000 });
    const order = page.locator(`[data-order="${po.number ?? ''}"]`);
    await expect(order).toContainText(`10.000 of ${po.productName ?? ''} still to come`);
    await expect(page.locator('[data-order]')).toHaveCount(1);
    await page.getByRole('link', { name: 'Show every order' }).click();
    await expect(page.getByText('Orders that still expect')).toHaveCount(0);

    await open(page, '/admin/vendors/receipts/new?item=prod_nobody_expects_this', 'Receive goods');
    await expect(page.getByText('No order is waiting for goods.').or(page.getByText(/No order still expects/))).toBeVisible({ timeout: 60_000 });
    await noHorizontalScroll(page);
  });

  test('the Receive goods button of an item on Stock levels opens that item’s orders, not a stand-alone form', async ({ page }, testInfo) => {
    test.slow();
    const tag = attemptTag(testInfo.project.name, testInfo.retry);
    const vendor = makeVendor(tag, 'approved');
    const po = makePo(tag, vendor.vendorId, 'stocked');
    await open(page, '/admin/inventory', /Inventory|Stock/);
    await page.getByPlaceholder('Search by SKU or item title...').fill(po.productName ?? '');
    const link = page.getByRole('link', { name: `Receive goods of ${po.productName ?? ''} against a purchase order` });
    await expect(link).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText('Receive Goods (Purchase Order Inward)')).toHaveCount(0);
    await link.click();
    await expect(page.getByRole('heading', { name: 'Receive goods', level: 2 })).toBeVisible({ timeout: 60_000 });
    await expect(page.locator(`[data-order="${po.number ?? ''}"]`)).toBeVisible({ timeout: 60_000 });
  });
});
