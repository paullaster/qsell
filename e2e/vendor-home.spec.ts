import { expect, test } from '@playwright/test';
import { noHorizontalScroll } from './support/page';
import { attemptTag, makeVendor, signedOutPage, signInAsVendor } from './support/vendors';

test.describe('the vendor home', () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test('an approved vendor lands on what needs doing, with every tile a way in, and no onboarding story', async ({ browser }, testInfo) => {
    test.slow();
    const vendor = makeVendor(attemptTag(testInfo.project.name, testInfo.retry), 'approved');
    const w = await signedOutPage(browser, testInfo);
    try {
      const v = w.page;
      await signInAsVendor(v, vendor);
      await expect(v.getByRole('heading', { name: vendor.legalName, level: 2 })).toBeVisible({ timeout: 90_000 });
      await expect(v.getByText('Active', { exact: true }).first()).toBeVisible();
      await expect(v.getByRole('region', { name: /Needs your attention|Nothing is waiting/ })).toBeVisible({ timeout: 60_000 });
      for (const name of [/^Requests to answer: \d+$/, /^Orders to confirm: \d+$/, /^Invoices sent back: \d+$/, /^Documents to renew: \d+$/, /^Prequalification to finish: \d+$/]) {
        await expect(v.getByRole('link', { name })).toBeVisible();
      }
      await expect(v.getByText('Your application so far')).toHaveCount(0);
      await expect(v.getByRole('link', { name: 'Open my profile' })).toHaveCount(0);
      await noHorizontalScroll(v);
      await v.getByRole('link', { name: /^Orders to confirm: \d+$/ }).click();
      await expect(v).toHaveURL(/\/vendor\/orders$/, { timeout: 30_000 });
    } finally {
      await w.close();
    }
  });
});
