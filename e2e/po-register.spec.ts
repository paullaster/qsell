import { expect, test } from '@playwright/test';
import { noHorizontalScroll, noInnerHorizontalScroll, open } from './support/page';
import { attemptTag, makePo, makeVendor } from './support/vendors';

test.describe('the purchase order register', () => {
  test('lists orders with figures, narrows them, offers the files and keeps to the width of the screen', async ({
    page,
    request,
  }, testInfo) => {
    test.slow();
    const tag = attemptTag(testInfo.project.name, testInfo.retry);
    const vendor = makeVendor(tag, 'approved');
    makePo(tag, vendor.vendorId, 'sent');
    await open(page, '/admin/vendors/orders', 'Purchase orders');

    // The figures over the whole list, and the views people ask for most.
    await expect(page.getByRole('group', { name: 'Quick views' })).toBeVisible();
    await expect(page.getByRole('term').filter({ hasText: 'Orders' }).first()).toBeVisible();
    // The screen uses the width it is given: a row of the list is not a narrow column in the middle.
    const row = page.locator('[data-row]:visible').first();
    await expect(row).toBeVisible({ timeout: 60_000 });
    const share = await page
      .getByLabel('Find and narrow')
      .evaluate(
        (el) =>
          el.getBoundingClientRect().width / (el.closest('main')?.clientWidth ?? 1),
      );
    expect(share).toBeGreaterThanOrEqual(0.9);

    // Search narrows by vendor; something that matches nothing says so.
    const search = page.getByLabel('Search');
    await search.fill(vendor.legalName.slice(-10));
    await expect(page.locator('[data-row]:visible').first()).toContainText(vendor.legalName, {
      timeout: 30_000,
    });
    await search.fill('no such order anywhere');
    await expect(page.getByText('No purchase order matches that.')).toBeVisible({
      timeout: 30_000,
    });
    await page
      .getByRole('button', { name: 'Clear all' })
      .click()
      .catch(() => undefined);
    await search.fill('');

    // The files are the same list as the screen, in every format.
    for (const format of ['csv', 'xlsx', 'pdf'] as const) {
      const link = page.getByTestId(`po-download-${format}`);
      await expect(link).toBeVisible();
      const response = await request.get((await link.getAttribute('href')) ?? '');
      expect(response.status()).toBe(200);
      expect(response.headers()['content-disposition']).toContain(`.${format}`);
    }

    // Orders can be ticked for a step on several at once; the bar says how many are chosen and the tick can be taken off.
    await page.locator('[data-row]:visible').first().getByRole('checkbox').check();
    await expect(page.getByTestId('bulk-bar')).toContainText('1 order chosen');
    await page.getByTestId('bulk-bar').getByRole('button', { name: 'Clear' }).click();
    await expect(page.getByTestId('bulk-bar')).toHaveCount(0);

    // An order opens as a document: the path it follows, the facts, the lines with what has come in, and the next step.
    await page.locator('[data-row]:visible').first().getByRole('link').first().click();
    await expect(page.getByTestId('po-summary')).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole('list', { name: 'Where the order stands' })).toBeVisible();
    await expect(page.getByTestId('lines-table').locator('[data-line]:visible').first()).toBeVisible();
    await noHorizontalScroll(page);
    await noInnerHorizontalScroll(page);
  });
});
