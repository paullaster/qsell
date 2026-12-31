import { expect, test } from '@playwright/test';
import { noHorizontalScroll, noNativeSelect, open } from './support/page';
import { pick } from './support/quotes';
import { attemptTag, invoiceTool, makePo, makeRfq, makeVendor } from './support/vendors';

test.describe('vendor contracts', () => {
  test('are written, approved by another person, and an order is called off at the agreed price within the limit', async ({ page }, testInfo) => {
    test.slow();
    const tag = attemptTag(testInfo.project.name, testInfo.retry);
    const vendor = makeVendor(tag, 'approved');
    const cat = makeRfq(tag, [vendor.vendorId], 'category');
    const stocked = makePo(tag, vendor.vendorId, 'stocked');
    const day = (add: number) => new Date(Date.now() + add * 86_400_000).toISOString().slice(0, 10);

    await open(page, '/admin/vendors/contracts', 'Vendor contracts');
    await noNativeSelect(page);
    await noHorizontalScroll(page);
    await page.getByRole('link', { name: 'New contract' }).click();
    await expect(page.getByRole('heading', { name: 'New vendor contract', level: 2 })).toBeVisible({ timeout: 60_000 });
    await page.getByLabel('Title').fill(`Panels ${tag}`);
    await pick(page, page.getByRole('combobox', { name: 'Vendor' }), vendor.legalName, new RegExp(vendor.legalName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    await pick(page, page.getByRole('combobox', { name: 'Category' }), cat.categoryName.slice(-10), new RegExp(cat.categoryName));
    await pick(page, page.getByRole('combobox', { name: 'Currency' }), 'KES', /KES/);
    await page.getByLabel('Last day').fill(day(365));
    await page.getByRole('button', { name: 'Save and add the items' }).click();
    // The items are added on the saved draft, a page at a time: an item picked from the catalogue, the unit its own column, a price and a limit.
    await expect(page.getByRole('heading', { name: /^Contract /, level: 2 })).toBeVisible({ timeout: 60_000 });
    await pick(page, page.getByRole('combobox', { name: 'Add a stock item' }), stocked.productName ?? '', new RegExp(stocked.productName ?? ''));
    await page.getByLabel('Agreed price', { exact: true }).first().fill('100');
    await page.getByLabel('Most to order', { exact: true }).first().fill('10');
    await page.getByRole('button', { name: 'Add', exact: true }).first().click();
    await expect(page.getByLabel('Unit of line 1').locator('visible=true').first()).toBeVisible({ timeout: 30_000 });
    await noNativeSelect(page);
    await noHorizontalScroll(page);
    await page.getByRole('button', { name: 'Send for approval' }).dispatchEvent('click');
    await expect(page.getByText(/You wrote this contract, so another person approves it\./)).toBeVisible({ timeout: 60_000 });
    await noHorizontalScroll(page);
    const id = /contracts\/([0-9a-f-]{36})/.exec(page.url())?.[1] ?? '';

    invoiceTool('contract-approve', id);
    await page.reload();
    await expect(page.getByRole('heading', { name: /^Contract CTR-\d{4}-\d{5}/, level: 2 })).toBeVisible({ timeout: 60_000 });
    const take = page.getByLabel(`Order of ${stocked.productName ?? ''}`);
    await expect(async () => {
      await take.fill('11');
      await page.getByRole('button', { name: /^Order 1 item from this contract$/ }).dispatchEvent('click');
      await expect(page.getByText(/only 10 is left on the contract/)).toBeVisible({ timeout: 3000 });
    }).toPass({ timeout: 60_000 });
    await take.fill('4');
    await page.getByRole('button', { name: /^Order 1 item from this contract$/ }).dispatchEvent('click');
    await expect(page).toHaveURL(/\/admin\/vendors\/orders\/[0-9a-f-]{36}/, { timeout: 60_000 });

    await open(page, `/admin/vendors/contracts/${id}`, /^Contract CTR-/);
    await expect(page.getByTestId('call-off-row').first()).toContainText('6', { timeout: 60_000 });
    await noHorizontalScroll(page);
  });
});
