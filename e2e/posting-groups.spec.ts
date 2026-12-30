import { resultIn } from './support/messages';
import { expect, test } from '@playwright/test';
import { noHorizontalScroll, noInnerHorizontalScroll, noNativeSelect, open } from './support/page';

test.describe('posting groups', () => {
  test('the screen has a tab for every kind, and the bank tabs show the default group with no scrolling sideways', async ({ page }) => {
    await open(page, '/admin/finance/posting-groups', 'Posting groups');
    const tabs = page.getByRole('tablist', { name: 'What the group is for' });
    for (const name of ['Customers', 'Vendors', 'Items', 'Staff', 'Bank accounts', 'Payment methods']) {
      await expect(tabs.getByRole('tab', { name })).toBeVisible({ timeout: 30_000 });
    }
    await tabs.getByRole('tab', { name: 'Bank accounts' }).click();
    const groups = page.getByRole('region', { name: 'Bank groups' });
    await expect(groups.getByTestId('pg-group').first()).toContainText('Default', { timeout: 30_000 });
    await noNativeSelect(page);
    await noHorizontalScroll(page);
    await noInnerHorizontalScroll(page);
  });

  test('a bank group is made with a code and a name, and a clash on the code is refused in plain words', async ({ page }) => {
    const code = `E2E${Date.now().toString(36).toUpperCase().slice(-6)}`;
    await open(page, '/admin/finance/posting-groups', 'Posting groups');
    await page.getByRole('tab', { name: 'Payment methods' }).click();
    const groups = page.getByRole('region', { name: 'Bank groups' });
    await groups.getByRole('button', { name: 'New group' }).click({ timeout: 30_000 });
    const form = page.getByRole('form', { name: 'New bank group' });
    await form.getByLabel('Code').fill(code);
    await form.getByLabel('Name').fill(`Group ${code}`);
    await form.getByRole('button', { name: 'Save' }).click();
    await expect(groups.getByTestId('pg-group').filter({ hasText: code })).toBeVisible({ timeout: 30_000 });
    await groups.getByRole('button', { name: 'New group' }).click();
    const again = page.getByRole('form', { name: 'New bank group' });
    await again.getByLabel('Code').fill(code);
    await again.getByLabel('Name').fill('Same code again');
    await again.getByRole('button', { name: 'Save' }).click();
    await expect(resultIn(page, 'alert').filter({ hasText: 'already a group' })).toBeVisible();
    await noHorizontalScroll(page);
  });
});
