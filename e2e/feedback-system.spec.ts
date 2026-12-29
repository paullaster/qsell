import { expect, test, type Page } from '@playwright/test';

const waitForHydration = async (page: Page, name: RegExp) =>
  await expect
    .poll(() => page.getByRole('button', { name }).first().evaluate((el) => Object.keys(el).some((k) => k.startsWith('__reactProps'))).catch(() => false), { timeout: 90_000 })
    .toBe(true);

test.describe('the feedback system', () => {
  test('the list of recent messages opens from the console header and closes with Escape', async ({ page }) => {
    await page.goto('/admin');
    await waitForHydration(page, /^Recent messages$/);
    await page.getByRole('button', { name: 'Recent messages' }).click();
    const dialog = page.getByRole('dialog', { name: 'Recent messages' });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('Nothing yet');
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  });

  test('on the shop the list opens too, on a phone from the account menu', async ({ page }, testInfo) => {
    await page.goto('/');
    const phone = testInfo.project.name === 'phone';
    if (phone) {
      await expect(page.getByRole('button', { name: /^Account menu/ })).toBeVisible({ timeout: 60_000 });
      await waitForHydration(page, /^Account menu/);
      await page.getByRole('button', { name: /^Account menu/ }).click();
    } else {
      await waitForHydration(page, /^Recent messages$/);
    }
    await page.getByRole('button', { name: 'Recent messages' }).click();
    await expect(page.getByRole('dialog', { name: 'Recent messages' })).toBeVisible();
  });
});
