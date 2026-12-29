import { expect, test } from '@playwright/test';
import { noHorizontalScroll, noNativeSelect, open } from './support/page';
import { pick } from './support/quotes';
import { attemptTag, invoiceTool, makeRfq, makeVendor } from './support/vendors';

test.describe('purchase requisitions', () => {
  test('are written and sent, approved by another person, and turned into a request for quotation', async ({ page }, testInfo) => {
    test.slow();
    const tag = attemptTag(testInfo.project.name, testInfo.retry);
    const vendor = makeVendor(tag, 'approved');
    const cat = makeRfq(tag, [vendor.vendorId], 'category');

    await open(page, '/admin/vendors/requisitions', 'Purchase requisitions');
    await noNativeSelect(page);
    await noHorizontalScroll(page);
    // The list is the shared one: figures, quick views, a search and files, with nothing wider than the screen.
    await expect(page.getByRole('group', { name: 'Quick views' })).toBeVisible();
    await expect(page.getByTestId('req-download-csv')).toBeVisible();
    await page.getByRole('link', { name: 'New requisition' }).click();
    await expect(page.getByRole('heading', { name: 'New purchase requisition', level: 2 })).toBeVisible({ timeout: 60_000 });
    await page.getByLabel('What is it for (a short title)').fill(`Chairs ${tag}`);
    await page.getByLabel('Why it is needed').fill('Eight new hires');
    await pick(page, page.getByRole('combobox', { name: 'Kind of purchase' }), cat.categoryName.slice(-10), new RegExp(cat.categoryName));
    await pick(page, page.getByRole('combobox', { name: 'Currency' }), 'KES', /KES/);
    // The details are saved first; the items are kept as they are written, a page at a time.
    await page.getByRole('button', { name: 'Save and add items' }).click();
    await expect(page.getByRole('heading', { name: /^Requisition .*draft/i, level: 2 })).toBeVisible({ timeout: 60_000 });
    const free = page.getByRole('form', { name: 'Add something that is not a stock item' });
    await free.getByLabel('Something that is not a stock item').fill('Office chair');
    await free.getByLabel('Quantity').fill('8');
    await pick(page, free.getByRole('combobox', { name: 'Unit' }), 'PCS', /PCS/);
    await free.getByLabel('Estimated price each').fill('4500');
    await free.getByRole('button', { name: 'Add' }).click();
    const line = page.locator('[data-line]:visible').first();
    await expect(line).toBeVisible({ timeout: 30_000 });
    await expect(line).toContainText('36,000.00');
    await expect(page.getByTestId('requisition-footer')).toContainText('36,000.00');
    await expect(page.getByTestId('requisition-footer')).toBeInViewport();
    // An edit is saved on its own a moment later.
    await line.getByLabel('Quantity of line 1').fill('10');
    await expect(page.getByText('All changes saved')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('requisition-footer')).toContainText('45,000.00');
    await page.getByRole('button', { name: 'Send for approval' }).dispatchEvent('click');
    await expect(page.getByRole('heading', { name: /^Requisition PRQ-\d{4}-\d{5}/, level: 2 })).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText(/You wrote this requisition, so another person decides it\./)).toBeVisible();
    await noHorizontalScroll(page);
    const id = /requisitions\/([0-9a-f-]{36})/.exec(page.url())?.[1] ?? '';

    invoiceTool('requisition-approve', id);
    await page.reload();
    const when = new Date(Date.now() + 14 * 86_400_000);
    const two = (n: number) => String(n).padStart(2, '0');
    const convert = page.getByRole('button', { name: 'A request for quotation' });
    await expect(async () => {
      await page.getByLabel('Quotes due by').fill(`${String(when.getFullYear())}-${two(when.getMonth() + 1)}-${two(when.getDate())}T10:00`);
      await expect(convert).toBeEnabled({ timeout: 2000 });
    }).toPass({ timeout: 60_000 });
    await convert.dispatchEvent('click');
    await expect(page.getByRole('heading', { name: 'Draft request', level: 2 })).toBeVisible({ timeout: 60_000 });
    await open(page, `/admin/vendors/requisitions/${id}`, /^Requisition PRQ-/);
    await expect(page.getByText(/It became a request for quotation/)).toBeVisible({ timeout: 60_000 });
  });

  test('are taken back with one button until an approver has approved, and can be sent again', async ({ page }, testInfo) => {
    test.slow();
    const tag = attemptTag(testInfo.project.name, testInfo.retry);
    const vendor = makeVendor(tag, 'approved');
    const cat = makeRfq(tag, [vendor.vendorId], 'category');
    await open(page, '/admin/vendors/requisitions/new', 'New purchase requisition');
    await page.getByLabel('What is it for (a short title)').fill(`Lamps ${tag}`);
    await page.getByLabel('Why it is needed').fill('Replace broken lamps');
    await pick(page, page.getByRole('combobox', { name: 'Kind of purchase' }), cat.categoryName.slice(-10), new RegExp(cat.categoryName));
    await pick(page, page.getByRole('combobox', { name: 'Currency' }), 'KES', /KES/);
    await page.getByRole('button', { name: 'Save and add items' }).click();
    await expect(page.getByRole('heading', { name: /^Requisition .*draft/i, level: 2 })).toBeVisible({ timeout: 60_000 });
    const free = page.getByRole('form', { name: 'Add something that is not a stock item' });
    await free.getByLabel('Something that is not a stock item').fill('Desk lamp');
    await free.getByLabel('Quantity').fill('3');
    await pick(page, free.getByRole('combobox', { name: 'Unit' }), 'PCS', /PCS/);
    await free.getByLabel('Estimated price each').fill('900');
    await free.getByRole('button', { name: 'Add' }).click();
    await expect(page.locator('[data-line]:visible').first()).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Send for approval' }).dispatchEvent('click');
    await expect(page.getByRole('heading', { name: /^Requisition PRQ-\d{4}-\d{5}/, level: 2 })).toBeVisible({ timeout: 60_000 });
    // The writer has one way to take it back, and nothing to explain.
    const recall = page.getByRole('button', { name: 'Recall' });
    await expect(recall).toBeVisible({ timeout: 30_000 });
    await noHorizontalScroll(page);
    await recall.dispatchEvent('click');
    await expect(page.getByText('Recalled. It is a draft again.')).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole('button', { name: 'Send for approval' })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('button', { name: 'Recall' })).toHaveCount(0);
    // A draft again, it is sent again and can be recalled again.
    await page.getByRole('button', { name: 'Send for approval' }).dispatchEvent('click');
    await expect(page.getByRole('button', { name: 'Recall' })).toBeVisible({ timeout: 60_000 });
  });
});
