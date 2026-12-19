import { expect, test } from '@playwright/test';
import { noHorizontalScroll, noInnerHorizontalScroll, noNativeSelect, open } from './support/page';
import { pick } from './support/quotes';
import { attemptTag } from './support/vendors';

test.describe('a new price list', () => {
  test('is made on its own page, says where its currency comes from, and explains what is missing instead of doing nothing', async ({ page }, testInfo) => {
    test.slow();
    const tag = attemptTag(testInfo.project.name, testInfo.retry);
    const name = `Wholesale ${tag}`;
    await open(page, '/admin/pricing', /Price lists/);
    await page.getByRole('link', { name: 'New price list' }).click();
    await expect(page.getByRole('heading', { name: 'New price list', level: 2 })).toBeVisible({ timeout: 60_000 });
    await noNativeSelect(page);
    await noHorizontalScroll(page);
    await noInnerHorizontalScroll(page);

    // The currency is the company's base currency, and the screen says so.
    await expect(page.getByRole('combobox', { name: 'Currency' })).toHaveValue(/KES/);
    await expect(page.getByText(/Your company.s base currency is KES/)).toBeVisible();

    // The code follows the name until the person writes their own.
    await page.getByLabel('Name', { exact: true }).fill(name);
    await expect(page.getByLabel('Code', { exact: true })).toHaveValue(name.toUpperCase().replace(/[^A-Z0-9]+/g, '-'));

    // Saving without a reason is explained, not silently refused.
    await page.getByRole('button', { name: 'Create as draft' }).click();
    await expect(page.getByRole('alert').filter({ hasText: /Choose a reason/ })).toBeVisible({ timeout: 30_000 });

    await pick(page, page.getByRole('combobox', { name: 'Reason' }), 'other', /other/i);
    await page.getByLabel(/^Comment/).fill('A price list for wholesale customers');
    await expect(page.getByRole('alert').filter({ hasText: /Choose a reason/ })).toHaveCount(0);
    await page.getByRole('button', { name: 'Create as draft' }).click();
    await expect(page).toHaveURL(/\/admin\/pricing\/lists\/[0-9a-f-]{36}/, { timeout: 60_000 });
    await expect(page.getByText(name).first()).toBeVisible({ timeout: 30_000 });
  });
});
