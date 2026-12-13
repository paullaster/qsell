import { expect, test } from '@playwright/test';
import { noHorizontalScroll, noInnerHorizontalScroll, noNativeSelect, open } from './support/page';

test.describe('staff debtors', () => {
  test('the screen shows what waits for a statement, what staff owe and the posting groups, with no scrolling sideways', async ({
    page,
  }) => {
    await open(page, '/admin/finance/staff-debtors', 'Staff debtors');
    await expect(page.getByRole('heading', { name: 'M-Pesa not yet verified' })).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByRole('heading', { name: 'What staff owe' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Staff posting groups' })).toBeVisible();
    // The company's default group is there from the start.
    await expect(page.getByRole('list', { name: 'Groups' })).toContainText('(default)');
    await expect(page.getByRole('button', { name: 'Check against the statements' })).toBeVisible();
    await noNativeSelect(page);
    await noHorizontalScroll(page);
    await noInnerHorizontalScroll(page);
  });
});
