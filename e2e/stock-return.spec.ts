import { expect, test } from '@playwright/test';
import { noHorizontalScroll, noNativeSelect, open } from './support/page';
import { pick } from './support/quotes';
import { stockedProduct } from './support/stock-fixtures';
import { attemptTag, invoiceTool, makeVendor } from './support/vendors';

test.describe('stock sent back to a vendor with no goods note', () => {
  test('is written, held for another person to post, and listed with the goods returns', async ({ page }, testInfo) => {
    test.slow();
    const tag = attemptTag(testInfo.project.name, testInfo.retry);
    invoiceTool('prepare');
    const vendor = makeVendor(tag, 'approved');
    const product = stockedProduct(tag, 10);
    invoiceTool('stock-count', `${product.id}|10`);

    await open(page, '/admin/vendors/returns', 'Goods sent back to vendors');
    await expect(page.getByRole('link', { name: 'Send stock back' })).toHaveAttribute('href', '/admin/vendors/returns/store/new');
    // The first visit compiles the page on the development server, so the screen is opened with the helper that waits it out.
    await open(page, '/admin/vendors/returns/store/new', 'Send stock back');
    await noNativeSelect(page);
    await noHorizontalScroll(page);
    const form = page.getByRole('form', { name: 'Return of stock' });
    await pick(page, form.getByRole('combobox', { name: 'Vendor' }), vendor.legalName, new RegExp(vendor.legalName));
    await pick(page, form.getByRole('combobox', { name: 'Why' }), 'faulty', /Found faulty/);
    await pick(page, form.getByRole('combobox', { name: 'Product 1' }), product.name, new RegExp(product.name));
    await form.getByLabel('Quantity 1').fill('3');
    await form.getByLabel('Cost each 1').fill('25');
    await form.getByRole('button', { name: 'Save the return' }).dispatchEvent('click');
    await expect(page.getByRole('heading', { name: /^Stock return \(not posted yet\)/, level: 2 })).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText('You wrote this return, so another person has to post it.')).toBeVisible();
    await noHorizontalScroll(page);
    const returnId = /store\/([0-9a-f-]{36})/.exec(page.url())?.[1] ?? '';

    invoiceTool('stock-return-post', returnId);
    await page.reload();
    await expect(page.getByRole('heading', { name: /^Stock return PRT-\d{4}-\d{5}/, level: 2 })).toBeVisible({ timeout: 60_000 });
    await open(page, '/admin/vendors/returns', 'Goods sent back to vendors');
    await expect(page.getByRole('list', { name: 'Stock returns' }).getByText(/PRT-\d{4}-\d{5}/).first()).toBeVisible({ timeout: 60_000 });
  });
});
