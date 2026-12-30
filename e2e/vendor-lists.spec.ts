import { saidIn } from './support/messages';
import { expect, test } from '@playwright/test';
import { noHorizontalScroll } from './support/page';
import { attemptTag, makeVendor, signedOutPage, signInAsVendor } from './support/vendors';

test.describe('the vendor portal lists', () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test('each list is the shared list: views with their counts, a search where there is one, a plain empty state, and no sideways scrolling', async ({ browser }, testInfo) => {
    test.slow();
    const vendor = makeVendor(attemptTag(testInfo.project.name, testInfo.retry), 'approved');
    const w = await signedOutPage(browser, testInfo);
    try {
      const v = w.page;
      await signInAsVendor(v, vendor);
      await v.goto('/vendor/rfqs');
      await expect(v.getByRole('heading', { name: 'Requests for quotation', level: 2 })).toBeVisible({ timeout: 90_000 });
      for (const label of [/^To answer \(\d+\)$/, /^Submitted \(\d+\)$/, /^Awarded to you \(\d+\)$/, /^Closed \(\d+\)$/, /^All \(\d+\)$/]) await expect(v.getByRole('button', { name: label })).toBeVisible();
      await expect(v.getByRole('button', { name: 'Closing soonest' })).toBeVisible();
      await expect(v.getByPlaceholder('Request, its number or category')).toBeVisible();
      await expect(saidIn(v, /You have not been invited to any request yet|Nothing here/)).toBeVisible();
      await noHorizontalScroll(v);

      await v.goto('/vendor/orders');
      await expect(v.getByRole('heading', { name: 'Purchase orders', level: 2 })).toBeVisible({ timeout: 60_000 });
      for (const label of [/^To confirm \(\d+\)$/, /^Open \(\d+\)$/, /^All \(\d+\)$/]) await expect(v.getByRole('button', { name: label })).toBeVisible();
      await v.getByRole('button', { name: /^All \(\d+\)$/ }).click();
      await expect(saidIn(v, /You have no purchase orders yet|Nothing here/)).toBeVisible({ timeout: 30_000 });
      await noHorizontalScroll(v);

      for (const [path, heading, empty] of [['/vendor/invoices', 'Invoices', 'You have not made an invoice yet.'], ['/vendor/credits', 'Credit notes', 'You have not made a credit note yet.'], ['/vendor/payments', 'Payments', 'We have not paid you yet through the portal.']] as const) {
        await v.goto(path);
        await expect(v.getByRole('heading', { name: heading, level: 2 })).toBeVisible({ timeout: 60_000 });
        await expect(v.getByText(empty)).toBeVisible();
        await noHorizontalScroll(v);
      }
    } finally {
      await w.close();
    }
  });
});
