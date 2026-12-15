import { expect, test } from '@playwright/test';
import { attemptTag, makeVendor, signedOutPage } from './support/vendors';

test.describe('the vendor portal shows what staff already entered', () => {
  test('a vendor staff added in full finds its trading name, phone and tax number on the portal forms', async ({
    browser,
  }, testInfo) => {
    test.slow();
    const tag = attemptTag(testInfo.project.name, testInfo.retry);
    const vendor = makeVendor(tag, 'staffprefilled') as ReturnType<typeof makeVendor> & {
      tradingName: string;
    };
    const w = await signedOutPage(browser, testInfo);
    try {
      const page = w.page;
      await page.goto('/vendor/login');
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
      await page.getByLabel('Email address').fill(vendor.email);
      await page.getByLabel('Password', { exact: true }).fill(vendor.password);
      await page.getByRole('button', { name: 'Sign in', exact: true }).click();
      await expect(page).toHaveURL(/\/vendor$/, { timeout: 90_000 });

      await page.goto('/vendor/profile/profile');
      await expect(page.getByLabel('Trading name')).toHaveValue(vendor.tradingName, {
        timeout: 60_000,
      });
      await expect(page.getByLabel('Business phone')).toHaveValue('0711222333');
      // The business as the buyer knows it is shown, and the form shows what staff entered.
      await expect(page.getByLabel('The business as the buyer knows it')).toContainText(
        vendor.legalName,
      );
      await page.goto('/vendor/profile/financial');
      await expect(page.getByLabel('Payment terms you offer (days)')).toHaveValue('30', {
        timeout: 60_000,
      });
      await page.goto('/vendor/profile/contacts');
      // The contact staff entered is in the list of contact persons, with its email and phone.
      const contacts = page.getByLabel('Contact persons');
      await expect(contacts).toContainText(`fixture-${tag}@example.test`, { timeout: 60_000 });
      await expect(contacts).toContainText('0711222333');
      await page.goto('/vendor/profile/business');
      await expect(page.getByLabel(/Tax (identification|ID|number|PIN)/i).first()).not.toHaveValue(
        '',
        { timeout: 60_000 },
      );
    } finally {
      await w.close();
    }
  });
});
