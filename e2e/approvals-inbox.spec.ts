import { expect, test } from '@playwright/test';
import { clickUntilVisible, noHorizontalScroll, noNativeSelect, open } from './support/page';

/** The seed leaves 27 documents waiting on the admin, sent by the admin (their step allows it). */
test.describe('approvals inbox and my requests', () => {
  test('the inbox shows a page, finds by text on the server, narrows to overdue and opens a review with its history closed', async ({ page }) => {
    await open(page, '/admin/approvals/inbox', 'Waiting on me');
    await noNativeSelect(page);
    await expect(page.getByLabel('Figures for this list')).toContainText('27', { timeout: 30_000 });
    const rows = page.getByTestId('inbox-row');
    await expect(rows).toHaveCount(25, { timeout: 30_000 });

    // The next page comes from the server, and the button goes when nothing is left.
    await clickUntilVisible(page.getByRole('button', { name: 'Show more' }), rows.nth(26));
    await expect(rows).toHaveCount(27);
    await expect(page.getByRole('button', { name: 'Show more' })).toHaveCount(0);

    // Text is searched in the database, not in the page.
    await page.getByLabel('Search').fill('e2e-inbox-07');
    await expect(rows).toHaveCount(1, { timeout: 30_000 });
    // The row names the request and its amount, not the seeded document's number; this request is the one asked for 12.
    await expect(rows.first()).toContainText(/KES\s*12(?!\d)/);
    await page.getByLabel('Search').fill('zzz-nothing');
    await expect(page.getByText('No request matches that.')).toBeVisible({ timeout: 30_000 });
    await page.getByLabel('Search').fill('');
    await expect(rows.first()).toBeVisible({ timeout: 30_000 });

    // Nothing in the seed is overdue.
    await page.getByRole('button', { name: 'Overdue', exact: true }).click();
    await expect(page.getByText('No request matches that.')).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: 'All', exact: true }).click();

    // The list can be downloaded as it is shown.
    const csv = await page.request.get(await page.getByTestId('inbox-download-csv').getAttribute('href').then((h) => h ?? ''));
    expect(csv.ok()).toBe(true);
    expect(csv.headers()['content-type']).toContain('text/csv');

    // A review opens with its reasons and steps (it is not decided here). Its history is the last section, closed, and is read only when opened.
    await page.getByLabel('Search').fill('E2E-INBOX-03');
    await expect(rows.first()).toContainText(/KES\s*8(?!\d)/, { timeout: 30_000 });
    // One click: the screen is wired up by now (`open` waited for it).
    await rows.first().getByRole('button', { name: /^Review:/ }).click();
    const review = page.getByRole('dialog');
    await expect(review.getByText('Who decides', { exact: true })).toBeVisible({ timeout: 45_000 });
    await expect(review.getByRole('button', { name: 'Approve', exact: true })).toBeVisible({ timeout: 30_000 });
    const history = review.getByRole('button', { name: /^Approval history/ });
    await expect(history).toHaveAttribute('aria-expanded', 'false');
    await expect(review.getByRole('list', { name: 'Approval history' })).toHaveCount(0);
    await history.click();
    await expect(review.getByRole('list', { name: 'Approval history' })).toBeVisible({ timeout: 30_000 });
    await noHorizontalScroll(page);
  });

  test('my requests show a page, narrow by status on the server, sort, download and offer recalling', async ({ page }, testInfo) => {
    await open(page, '/admin/approvals/requests', 'My requests');
    await noNativeSelect(page);
    const rows = page.getByTestId('my-request-row');
    await expect(rows).toHaveCount(25, { timeout: 30_000 });
    await expect(page.getByLabel('Figures for this list')).toContainText('27', { timeout: 30_000 });
    await clickUntilVisible(page.getByRole('button', { name: 'Show more' }), rows.nth(26));
    await expect(rows).toHaveCount(27);
    // Nobody has decided these yet, so the sender may take them back.
    await expect(rows.first().getByRole('button', { name: /^Recall:/ })).toBeVisible();

    await page.getByRole('button', { name: 'Approved', exact: true }).click();
    await expect(page.getByText('No request matches that.')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('button', { name: 'Approved', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('button', { name: 'Waiting', exact: true }).click();
    await expect(rows.first()).toBeVisible({ timeout: 30_000 });

    // The head of the amount column sorts on the server (the table is drawn from the desktop width; a phone sorts with the picker).
    if (testInfo.project.name === 'desktop') {
      await page.getByRole('button', { name: 'Sort by amount' }).click();
      await expect(rows.first()).toContainText(/KES\s*5(?!\d)/, { timeout: 30_000 });
    }

    const csv = await page.request.get(await page.getByTestId('my-requests-download-csv').getAttribute('href').then((h) => h ?? ''));
    expect(csv.ok()).toBe(true);
    expect(csv.headers()['content-type']).toContain('text/csv');

    await noHorizontalScroll(page);
  });
});
