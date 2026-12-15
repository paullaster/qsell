import { expect, test, type Page } from '@playwright/test';
import { noHorizontalScroll } from './support/page';
import { E2E_ADMIN_EMAIL, E2E_ADMIN_PASSWORD } from './support/constants';
import { attemptTag, makeVendor, signedOutPage } from './support/vendors';

async function fill(page: Page, email: string, password: string): Promise<void> {
  await expect(page.getByLabel('Email address')).toBeVisible({ timeout: 60_000 });
  await expect
    .poll(
      () =>
        page
          .getByLabel('Email address')
          .evaluate((el) => Object.keys(el).some((k) => k.startsWith('__reactProps')))
          .catch(() => false),
      { timeout: 90_000 },
    )
    .toBe(true);
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}

test.describe('the vendor portal has its own sign-in', () => {
  test('a vendor who signs out comes back to the vendor sign-in, and signing in again opens the portal, never the shop', async ({
    browser,
  }, testInfo) => {
    test.slow();
    const tag = attemptTag(testInfo.project.name, testInfo.retry);
    const vendor = makeVendor(tag, 'approved');
    const w = await signedOutPage(browser, testInfo);
    try {
      const page = w.page;
      // A page of the portal asked for while signed out leads to the vendor sign-in, not the shop's.
      await page.goto('/vendor/orders');
      await expect(page).toHaveURL(/\/vendor\/login/, { timeout: 60_000 });
      await expect(page.getByRole('heading', { name: 'Sign in to your business' })).toBeVisible();
      await noHorizontalScroll(page);
      await fill(page, vendor.email, vendor.password);
      await expect(page).toHaveURL(/\/vendor\/orders$/, { timeout: 90_000 });

      // Signing out returns to the vendor sign-in; signing in again goes to the portal.
      await page.getByRole('button', { name: 'Sign out' }).click();
      await expect(page).toHaveURL(/\/vendor\/login$/, { timeout: 60_000 });
      await fill(page, vendor.email, vendor.password);
      await expect(page).toHaveURL(/\/vendor$/, { timeout: 90_000 });

      // The profile has an Edit button for every part the person may change.
      await page.goto('/vendor/profile');
      await expect(
        page
          .getByRole('button', { name: /Edit|Start/ })
          .or(page.getByRole('link', { name: /^(Edit|Start|View) / }))
          .first(),
      ).toBeVisible({ timeout: 60_000 });
      await noHorizontalScroll(page);
    } finally {
      await w.close();
    }
  });

  test('an account that is not a vendor is told so and is not left signed in', async ({
    browser,
  }, testInfo) => {
    const w = await signedOutPage(browser, testInfo);
    try {
      const page = w.page;
      await page.goto('/vendor/login');
      await fill(page, E2E_ADMIN_EMAIL, E2E_ADMIN_PASSWORD);
      await expect(page.getByRole('alert').filter({ hasText: 'vendor sign-in' })).toBeVisible({ timeout: 60_000 });
      await expect(page).toHaveURL(/\/vendor\/login/);
      await page.goto('/vendor');
      await expect(page).toHaveURL(/\/vendor\/login/, { timeout: 60_000 });
    } finally {
      await w.close();
    }
  });
});
