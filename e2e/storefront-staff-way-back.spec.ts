import { expect, test, type Page } from '@playwright/test';
import { attemptTag, makeShopper, signInAsShopper } from './support/vendors';

const accountMenu = (page: Page) => page.getByRole('button', { name: /^Account menu for / });

test.describe('the way back to the admin console from the shop', () => {
  test('a signed-in staff member finds it in the account menu and it opens the console', async ({ page }) => {
    await page.goto('/');
    await expect.poll(() => accountMenu(page).evaluate((el) => Object.keys(el).some((k) => k.startsWith('__reactProps'))).catch(() => false), { timeout: 90_000 }).toBe(true);
    await accountMenu(page).click();
    await page.getByRole('menuitem', { name: 'Back to admin console' }).click();
    await expect(page).toHaveURL(/\/admin/, { timeout: 60_000 });
  });

  test.describe('a shopper', () => {
    test.use({ storageState: { cookies: [], origins: [] } });

    test('is not offered it', async ({ page }, testInfo) => {
      test.slow();
      await signInAsShopper(page, makeShopper(attemptTag(testInfo.project.name, testInfo.retry), 13));
      await page.goto('/');
      await expect.poll(() => accountMenu(page).evaluate((el) => Object.keys(el).some((k) => k.startsWith('__reactProps'))).catch(() => false), { timeout: 90_000 }).toBe(true);
      await accountMenu(page).click();
      await expect(page.getByRole('menuitem', { name: 'My Orders' })).toBeVisible();
      await expect(page.getByRole('menuitem', { name: 'Back to admin console' })).toHaveCount(0);
    });
  });
});
