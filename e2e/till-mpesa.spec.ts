import { expect, test } from '@playwright/test';
import { gotoAdmin } from './support/quotes';
import { receivedTool } from './support/received-fixtures';
import { makeProduct } from './support/storefront-fixtures';
import { amountOf, closeCart, closeShiftRight, openCart, openShiftOnNewTill, tapProduct } from './support/till-kit';
import { noHorizontalScroll, noInnerHorizontalScroll } from './support/page';

test.describe('M-Pesa paid straight to the till', () => {
  test('the payment is offered by amount and payer, closes one sale, and cannot close another', async ({ page }, testInfo) => {
    test.slow();
    const tag = `tm${String(Date.now()).slice(-6)}`;
    const product = makeProduct(tag);
    await openShiftOnNewTill(page, testInfo, tag);
    await gotoAdmin(page, '/admin/cash-sales', 'Cash Sales');
    await expect(page.getByTestId('till-tile').first()).toBeVisible({ timeout: 60_000 });

    const startPaying = async () => {
      await tapProduct(page, product);
      await openCart(page);
      await expect(page.getByTestId('till-pay')).toBeEnabled({ timeout: 60_000 });
      await page.getByTestId('till-pay').click();
      return amountOf(await page.getByTestId('pay-total').innerText());
    };

    const total = await startPaying();
    const payer = `Payer ${tag}`;
    const made = receivedTool('pay', total.toFixed(2), payer);

    // M-Pesa cannot be taken on a typed amount alone: what came in is offered, with who paid and when, but never its code.
    await page.getByTestId('pay-method').filter({ hasText: 'M-Pesa' }).click();
    await expect(page.getByTestId('pay-full')).toHaveCount(0);
    await expect(page.getByTestId('received-box')).toBeVisible();
    const offered = page.getByTestId('received-item').filter({ hasText: payer });
    await expect(offered).toBeVisible({ timeout: 30_000 });
    await expect(offered).toContainText('KES');
    expect(await page.getByTestId('received-box').innerText()).not.toContain(made.code);
    await noHorizontalScroll(page);
    await noInnerHorizontalScroll(page);

    // A code that is not ten letters and numbers cannot be sent to be checked.
    await page.getByTestId('mpesa-code').fill('ABC');
    await expect(page.getByTestId('mpesa-check')).toBeDisabled();
    await page.getByTestId('mpesa-code').fill('');

    await offered.click();
    await expect(page.getByTestId('payment-confirmed')).toContainText(payer);
    await expect(page.getByTestId('pay-state')).toContainText('Paid in full');
    await page.getByTestId('pay-complete').click();
    await expect(page.getByTestId('receipt')).toContainText('Receipt RCT-', { timeout: 60_000 });
    expect(receivedTool('state', made.code)).toMatchObject({ state: 'consumed', consumedType: 'counter_sale' });
    await page.getByTestId('receipt').getByRole('button', { name: 'New sale' }).click();
    await closeCart(page);

    // The same payment is gone from the list, and its code is refused, however it is typed.
    await startPaying();
    await page.getByTestId('pay-method').filter({ hasText: 'M-Pesa' }).click();
    await expect(page.getByTestId('received-box')).toBeVisible();
    await expect(page.getByTestId('received-item').filter({ hasText: payer })).toHaveCount(0);
    await page.getByTestId('mpesa-code').fill(` ${made.code.toLowerCase()} `);
    await page.getByTestId('mpesa-check').click();
    await expect(page.getByTestId('mpesa-note').filter({ hasText: 'already used' })).toBeVisible({ timeout: 30_000 });

    // A code of a payment for another amount is refused too.
    const other = receivedTool('pay', (total + 7).toFixed(2), `Other ${tag}`);
    await page.getByTestId('mpesa-code').fill(other.code);
    await page.getByTestId('mpesa-check').click();
    await expect(page.getByTestId('mpesa-note').filter({ hasText: 'different amount' })).toBeVisible({ timeout: 30_000 });
    expect(receivedTool('state', other.code)).toMatchObject({ state: 'verified', consumedType: '' });

    await page.getByTestId('pay-method').filter({ hasText: 'E2E Cash' }).click();
    await page.getByTestId('quick-cash').getByRole('button').first().click();
    await page.getByTestId('pay-complete').click();
    await expect(page.getByTestId('receipt')).toContainText('Receipt RCT-', { timeout: 60_000 });
    await page.getByTestId('receipt').getByRole('button', { name: 'New sale' }).click();
    await closeCart(page);
    await closeShiftRight(page);
  });
});
