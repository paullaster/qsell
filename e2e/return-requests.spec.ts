import { expect, test, type Page } from '@playwright/test';
import { resultIn } from './support/messages';
import { AUTH_FILE } from './support/constants';
import { noHorizontalScroll, noInnerHorizontalScroll } from './support/page';
import { gotoAdmin } from './support/quotes';
import { attemptTag, makeShopper, signInAsShopper } from './support/vendors';

async function ask(page: Page, lamp: string): Promise<void> {
  const panel = page.getByRole('region', { name: 'Sending goods back' });
  await expect(panel).toBeVisible({ timeout: 60_000 });
  // The panel is drawn before it is wired up, so the first press is repeated until the form opens.
  await expect(async () => {
    await panel.getByRole('button', { name: 'Send something back' }).click();
    await expect(panel.getByRole('form', { name: 'Request to send goods back' })).toBeVisible({ timeout: 3000 });
  }).toPass({ timeout: 60_000 });
  const form = panel.getByRole('form', { name: 'Request to send goods back' });
  await expect(form.getByRole('button', { name: 'Send the request' })).toBeDisabled();
  await form.getByLabel(`Quantity of ${lamp}`).fill('1');
  await form.getByRole('radio', { name: 'It arrived damaged' }).check();
  await noHorizontalScroll(page);
  await form.getByRole('button', { name: 'Send the request' }).click();
  await expect(resultIn(panel, 'status').filter({ hasText: 'Your request has been sent' })).toBeVisible({ timeout: 30_000 });
}

test.describe('a shopper sending goods back', () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test('asks from their own order, takes the request back, asks again, and reads the shop’s answer', async ({ page, browser }, testInfo) => {
    test.slow();
    const tag = attemptTag(testInfo.project.name, testInfo.retry);
    const shopper = makeShopper(tag, 2, false, false, true);
    const orderId = shopper.orderIds[1] ?? '';
    const orderNumber = shopper.numbers[1] ?? '';
    const lamp = `Solar lamp ${tag}`;
    await signInAsShopper(page, shopper);

    // The order that is still pending has no invoice and shows no way to send goods back.
    await page.goto(`/profile/orders/${shopper.orderIds[0] ?? ''}`);
    await expect(page.getByRole('heading', { name: `Order ${shopper.numbers[0] ?? ''}`, level: 2, exact: true })).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole('region', { name: 'Sending goods back' })).toHaveCount(0);

    await page.goto(`/profile/orders/${orderId}`);
    await ask(page, lamp);
    const panel = page.getByRole('region', { name: 'Sending goods back' });
    await expect(panel.getByTestId('my-return-request')).toContainText(new RegExp(`${lamp}\\s*1`));
    await expect(panel.getByTestId('my-return-request')).toContainText('Waiting for the shop');
    await noInnerHorizontalScroll(page);

    await panel.getByRole('button', { name: 'Withdraw the request' }).click();
    await expect(resultIn(panel, 'status').filter({ hasText: 'Your request was withdrawn' })).toBeVisible({ timeout: 30_000 });

    await ask(page, lamp);

    // The shop sees it and declines it with a reason.
    const staff = await browser.newContext({ storageState: AUTH_FILE });
    try {
      const office = await staff.newPage();
      await gotoAdmin(office, '/admin/sales-returns/requests', 'Return requests');
      await expect(office.getByRole('button', { name: `Decline the request for order ${orderNumber}` })).toBeVisible({ timeout: 60_000 });
      await expect(office.getByRole('listitem').filter({ hasText: orderNumber }).first()).toContainText(new RegExp(`${lamp}\\s*1`));
      await expect(async () => {
        await office.getByRole('button', { name: `Decline the request for order ${orderNumber}` }).click();
        await expect(office.getByLabel(/^Why is it declined/)).toBeVisible({ timeout: 3000 });
      }).toPass({ timeout: 60_000 });
      await office.getByLabel(/^Why is it declined/).fill('The seal was broken when it came back to us.');
      await office.getByRole('button', { name: 'Decline the request', exact: true }).click();
      await expect(office.getByRole('button', { name: `Accept the request for order ${orderNumber}` })).toHaveCount(0, { timeout: 30_000 });
    } finally {
      await staff.close();
    }

    await page.reload();
    const answer = page.getByRole('region', { name: 'Sending goods back' });
    await expect(answer).toContainText('The shop says: The seal was broken when it came back to us.', { timeout: 60_000 });
    await noHorizontalScroll(page);
  });
});
