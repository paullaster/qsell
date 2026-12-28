import { expect, test } from '@playwright/test';
import { noHorizontalScroll, noNativeSelect, open } from './support/page';

test.describe('CRM reports and the customer relationship section', () => {
  test('the report shows its sections for a period, refuses an upside-down period, and a customer card shows its relationship', async ({ page }) => {
    test.slow();
    await open(page, '/admin/crm/reports', 'Reports');
    await noNativeSelect(page);
    await noHorizontalScroll(page);
    for (const name of ['Leads', 'Deals', 'Cases', 'Messages, campaigns and surveys']) await expect(page.getByRole('region', { name })).toBeVisible({ timeout: 30_000 });
    await page.getByLabel('From', { exact: true }).fill('2027-03-05');
    await page.getByLabel('To', { exact: true }).fill('2027-03-01');
    await page.getByRole('button', { name: 'Show' }).click();
    await expect(page.getByRole('alert').filter({ hasText: /first day is after the last day/ })).toBeVisible({ timeout: 30_000 });

    await open(page, '/admin/customers/list', 'Customers');
    await page.getByTestId('customer-row').first().getByRole('link').first().click();
    await expect(page.getByRole('region', { name: 'Relationship' })).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole('heading', { name: 'Activity', exact: true })).toBeVisible();
    await noHorizontalScroll(page);
  });
});
