import { expect, test } from '@playwright/test';
import { noHorizontalScroll, noInnerHorizontalScroll, noNativeSelect, open } from './support/page';
import { gotoAdmin } from './support/quotes';

const SCREENS = [
  { path: '/admin/sales-returns/cash', title: 'Cash sale returns' },
  { path: '/admin/sales-returns/van', title: 'Van returns' },
  { path: '/admin/sales-returns/web', title: 'Web shop returns' },
  { path: '/admin/sales-returns/invoices', title: 'Invoice returns' },
] as const;

test.describe('sales returns', () => {
  test('each kind of sale has its own list, with dates, status and search, that fits the screen', async ({ page }) => {
    test.slow();
    for (const screen of SCREENS) {
      await gotoAdmin(page, screen.path, screen.title);
      await expect(page.getByLabel('Find a return')).toBeVisible({ timeout: 60_000 });
      await expect(page.getByLabel('From', { exact: true })).toBeVisible();
      await expect(page.getByLabel('To', { exact: true })).toBeVisible();
      await expect(page.getByRole('radio', { name: 'Still open' })).toBeAttached();
      await expect(page.getByTestId('returns-totals')).toContainText('Value credited', { timeout: 60_000 });
      await noNativeSelect(page);
      await noHorizontalScroll(page);
      await noInnerHorizontalScroll(page);
    }
    // Narrowing to a day long ago leaves nothing, and the words say so.
    await open(page, '/admin/sales-returns/cash', 'Cash sale returns');
    // The page is drawn before it is wired up, so the date is typed again until it is kept.
    await expect(async () => {
      await page.getByLabel('To', { exact: true }).fill('2000-01-31');
      await expect(page.getByLabel('To', { exact: true })).toHaveValue('2000-01-31', { timeout: 2000 });
    }).toPass({ timeout: 60_000 });
    await expect(page.getByTestId('returns-empty')).toContainText('No returns match', { timeout: 30_000 });
    await page.getByRole('button', { name: 'Show all dates' }).click();
    await expect(page.getByLabel('To', { exact: true })).toHaveValue('');
  });

  test('a list that does not exist is not found, and the requests screen opens', async ({ page }) => {
    await page.goto('/admin/sales-returns/nothing');
    await expect(page.getByText(/could not be found|not found|doesn.t exist/i).first()).toBeVisible({ timeout: 60_000 });
    await gotoAdmin(page, '/admin/sales-returns/requests', 'Return requests');
    await expect(page.getByRole('radio', { name: 'Waiting' })).toBeAttached({ timeout: 60_000 });
    // Other tests may have left requests behind, so what is listed is checked there (return-requests.spec.ts), not here.
    // Either nothing is listed, or at least one request is (whatever other tests left behind, drawn as a table or as cards).
    await expect(page.getByTestId('requests-empty').or(page.getByTestId('return-request').first())).toBeVisible({ timeout: 30_000 });
    await noNativeSelect(page);
    await noHorizontalScroll(page);
  });
});
