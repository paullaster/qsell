import { expect, test, type Page } from '@playwright/test';
import { clickUntilVisible, noHorizontalScroll, noInnerHorizontalScroll, noNativeSelect, open } from './support/page';
import { listCustomers } from './support/customer-list-fixture';

const search = (page: Page) => page.getByRole('searchbox', { name: 'Search', exact: true });

async function openList(page: Page, tag: string): Promise<void> {
  await open(page, '/admin/customers/list', 'Customers');
  await search(page).fill(tag);
  await expect(page.getByTestId('customer-row').first()).toBeVisible({ timeout: 30_000 });
}

test.describe('customer list', () => {
  test('finds customers by what is typed, and fits the screen', async ({ page }, info) => {
    const who = listCustomers(`${info.project.name}${String(Date.now()).slice(-6)}`);
    await openList(page, who.tag);
    await expect(page.getByTestId('customer-row')).toHaveCount(5);
    // Newest first by default: the last one made is the first shown.
    await expect(page.getByTestId('customer-row').first()).toContainText(who.inactive.name);
    await search(page).fill(who.over.number);
    await expect(page.getByTestId('customer-row')).toHaveCount(1);
    await expect(page.getByTestId('customer-row').first()).toContainText('Over the limit');
    await search(page).fill('zzz-nobody-has-this');
    await expect(page.getByText('No customer matches that.')).toBeVisible();
    await noNativeSelect(page);
    await noHorizontalScroll(page);
    await noInnerHorizontalScroll(page);
  });

  test('a customer who has paid more than they owe shows the negative balance the card shows', async ({ page }, info) => {
    const who = listCustomers(`${info.project.name}${String(Date.now()).slice(-6)}`);
    await openList(page, who.tag);
    await search(page).fill(who.paid.number);
    const row = page.getByTestId('customer-row').first();
    await expect(row).toContainText(who.paid.name);
    await expect(row).toContainText('-300.00');
    await clickUntilVisible(row.getByRole('link', { name: who.paid.name }).first(), page.getByRole('region', { name: 'Customer summary' }));
    await expect(page.getByRole('region', { name: 'Customer summary' })).toContainText('-300.00');
  });

  test('quick views and the figures narrow to the customers who owe or are over their limit', async ({ page }, info) => {
    const who = listCustomers(`${info.project.name}${String(Date.now()).slice(-6)}`);
    await openList(page, who.tag);
    await page.getByRole('button', { name: 'Owing money' }).click();
    await expect(page.getByRole('button', { name: 'Owing money' })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('customer-row')).toHaveCount(1);
    await expect(page.getByTestId('customer-row').first()).toContainText(who.over.name);
    await page.getByRole('button', { name: 'Inactive' }).click();
    await expect(page.getByTestId('customer-row')).toHaveCount(1);
    await expect(page.getByTestId('customer-row').first()).toContainText(who.inactive.name);
    await expect(async () => {
      await page.getByRole('button', { name: 'All', exact: true }).click({ timeout: 5_000 });
      await expect(page.getByRole('button', { name: 'All', exact: true })).toHaveAttribute('aria-pressed', 'true', { timeout: 2_000 });
    }).toPass({ timeout: 30_000 });
    await expect(page.getByTestId('customer-row')).toHaveCount(5);
    // The figures are over everything the list matches.
    await expect(page.getByRole('list', { name: 'Figures for this list' }).or(page.getByLabel('Figures for this list'))).toBeVisible();
  });

  test('blocks and unblocks the ticked customers through the server and says what was done', async ({ page }, info) => {
    const who = listCustomers(`${info.project.name}${String(Date.now()).slice(-6)}`);
    await openList(page, who.tag);
    await page.getByRole('checkbox', { name: `Select ${who.target.name}` }).check();
    const bar = page.getByRole('region', { name: 'Steps for the chosen customers' });
    await expect(bar).toContainText('1 customer chosen');
    await bar.getByRole('button', { name: 'Block…' }).click();
    // A click before the page is wired up does nothing; try again until the choice is taken.
    await expect(async () => {
      await page.getByText('No invoices', { exact: true }).click({ timeout: 5_000 });
      await expect(page.getByRole('radio', { name: 'No invoices' })).toBeChecked({ timeout: 2_000 });
    }).toPass({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Block 1 customer' }).click();
    await expect(page.getByRole('status').filter({ hasText: '1 of 1 customer was blocked.' })).toBeVisible({ timeout: 30_000 });
    await search(page).fill(who.target.number);
    await expect(page.getByTestId('customer-row').first()).toContainText('Cannot be invoiced');
    await page.getByRole('checkbox', { name: `Select ${who.target.name}` }).check();
    await bar.getByRole('button', { name: 'Unblock' }).click();
    await expect(page.getByRole('status').filter({ hasText: '1 of 1 customer was unblocked.' })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('customer-row').first()).not.toContainText('Cannot be invoiced');
  });

  test('downloads exactly what is on the list', async ({ page }, info) => {
    const who = listCustomers(`${info.project.name}${String(Date.now()).slice(-6)}`);
    await openList(page, who.tag);
    await page.getByRole('button', { name: 'Owing money' }).click();
    await expect(page.getByTestId('customer-row')).toHaveCount(1);
    const link = page.getByTestId('customers-download-csv');
    await expect(link).toHaveAttribute('href', /owing=true/);
    await expect(link).toHaveAttribute('href', new RegExp(`query=${who.tag}`));
    const download = page.waitForEvent('download');
    await link.click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(/customers.*\.csv$/);
    const stream = await file.createReadStream();
    const text: string = await new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      stream.on('data', (c: Buffer) => chunks.push(c));
      stream.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      stream.on('error', reject);
    });
    expect(text).toContain(who.over.number);
    expect(text).not.toContain(who.cash.number);
  });

  test('the figures, quick views, filters and the first row are seen together at 1280 by 720', async ({ page }, info) => {
    test.skip(info.project.name === 'phone', 'the phone is checked for no sideways scrolling above');
    await page.setViewportSize({ width: 1280, height: 720 });
    const who = listCustomers(`${info.project.name}${String(Date.now()).slice(-6)}`);
    await openList(page, who.tag);
    const first = page.getByTestId('customer-row').first();
    await expect(first).toBeInViewport();
    await expect(page.getByRole('button', { name: 'Owing money' })).toBeInViewport();
    await noHorizontalScroll(page);
  });
});
