import { expect, test } from '@playwright/test';
import { gotoAdmin } from './support/quotes';
import { makeProduct } from './support/storefront-fixtures';
import { closeCart, closeShiftRight, openCart, openShiftOnNewTill, tapProduct } from './support/till-kit';
import { noHorizontalScroll, noInnerHorizontalScroll } from './support/page';

test.describe('an M-Pesa prompt from the till', () => {
  test('M-Pesa offers a number and a Send prompt button; a prompt that cannot go out leaves the sale open to be paid another way', async ({ page }, testInfo) => {
    test.slow();
    const tag = `tp${String(Date.now()).slice(-6)}`;
    const product = makeProduct(tag);
    await openShiftOnNewTill(page, testInfo, tag);
    await gotoAdmin(page, '/admin/cash-sales', 'Cash Sales');
    await expect(page.getByTestId('till-tile').first()).toBeVisible({ timeout: 60_000 });
    await tapProduct(page, product);
    await openCart(page);
    await expect(page.getByTestId('till-pay')).toBeEnabled({ timeout: 60_000 });
    await page.getByTestId('till-pay').click();

    // Cash has no prompt; M-Pesa does.
    await page.getByTestId('pay-method').filter({ hasText: 'E2E Cash' }).click();
    await expect(page.getByTestId('prompt-box')).toHaveCount(0);
    await page.getByTestId('pay-method').filter({ hasText: 'M-Pesa' }).click();
    const box = page.getByTestId('prompt-box');
    await expect(box).toBeVisible();
    await noHorizontalScroll(page);
    await noInnerHorizontalScroll(page);

    // A number that is not a Kenyan mobile cannot be sent to.
    const send = page.getByTestId('prompt-send');
    await page.getByTestId('prompt-phone').fill('12345');
    await expect(send).toBeDisabled();
    await page.getByTestId('prompt-phone').fill('0712 345 678');
    await expect(send).toBeEnabled();
    await expect(send).toContainText('Send prompt for KES');

    // The test shop has no live M-Pesa connection, so the prompt cannot go out: the cashier is told, and nothing is counted as paid.
    await send.click();
    await expect(page.getByTestId('prompt-note').or(page.getByTestId('prompt-state'))).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId('pay-complete')).toBeDisabled();

    // The same sale is then paid in cash: no second sale, one receipt.
    const failed = page.getByTestId('pay-row').filter({ has: page.getByTestId('prompt-state') });
    if ((await failed.count()) > 0) await failed.getByRole('button', { name: /^Remove / }).click();
    await page.getByTestId('pay-method').filter({ hasText: 'E2E Cash' }).click();
    await page.getByTestId('quick-cash').getByRole('button').first().click();
    await expect(page.getByTestId('pay-state')).toContainText('Paid in full');
    await page.getByTestId('pay-complete').click();
    await expect(page.getByTestId('receipt')).toContainText('Receipt RCT-', { timeout: 60_000 });
    await page.getByTestId('receipt').getByRole('button', { name: 'New sale' }).click();
    await closeCart(page);
    await expect(page.getByTestId('shift-bar')).toContainText('1 sale(s) so far', { timeout: 30_000 });
    await closeShiftRight(page);
  });
});
