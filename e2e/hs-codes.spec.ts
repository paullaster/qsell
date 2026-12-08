import { expect, test } from '@playwright/test';
import { clickUntilVisible, noHorizontalScroll, open } from './support/page';

test.describe('HS codes', () => {
  test('a category is saved with its HS code, and a wrong code is refused in words', async ({ page }, testInfo) => {
    test.slow();
    const name = `Hs ${testInfo.project.name} ${String(testInfo.retry)} ${String(Date.now())}`;
    await open(page, '/admin/categories', 'Category Management');
    await clickUntilVisible(page.getByRole('button', { name: 'Add New Category' }), page.getByRole('heading', { name: 'Create Category' }));
    await page.getByPlaceholder('e.g. Smart Home & IoT').fill(name);
    const code = page.getByLabel('HS code');
    await code.fill('85A7');
    await page.getByRole('button', { name: 'Create Category' }).click();
    await expect(page.getByText('An HS code has digits only, for example 8517.12.00.')).toBeVisible();
    await code.fill('0902 30');
    await noHorizontalScroll(page);
    await page.getByRole('button', { name: 'Create Category' }).click();
    const row = page.getByRole('row').filter({ hasText: name });
    await expect(row).toBeVisible({ timeout: 60_000 });
    await row.getByTitle('Edit Category').click();
    await expect(page.getByLabel('HS code')).toHaveValue('0902.30');
  });
});
