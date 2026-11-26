import { expect, test } from '@playwright/test';
import { noHorizontalScroll, noNativeSelect } from './support/page';
import { makePlace, setLedger, stockedProduct } from './support/stock-fixtures';
import { vanTool } from './support/van-fixtures';

test.beforeAll(() => {
  setLedger('on');
  vanTool('reset-rep', 'start');
  vanTool('offline-on', 'on');
});
test.afterAll(() => {
  vanTool('reset-rep', 'end');
  setLedger('off');
});

/** A Monday some weeks ahead, so each project plans its day on a date of its own (the rep has one day a date). */
function mondayAhead(weeks: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + 1);
  while (d.getUTCDay() !== 1) d.setUTCDate(d.getUTCDate() + 1);
  d.setUTCDate(d.getUTCDate() + 7 * weeks);
  return d.toISOString().slice(0, 10);
}

test.describe('van sales: working with no signal', () => {
  test('the rep gets the phone ready, loses the signal, visits and sells, and what was written is taken in when the signal returns', async ({ page, context }, testInfo) => {
    test.slow();
    const phone = testInfo.project.name === 'phone';
    const tag = `of${String(Date.now()).slice(-6)}${phone ? 'p' : 'd'}`;
    const fixture = vanTool('day-route', tag, 'admin');
    const routeName = fixture.route ?? '';
    const shops = (fixture.shops ?? '').split('|');
    const place = `VOW${tag}`.toUpperCase();
    makePlace(place, `Offline warehouse ${tag}`);
    const soda = stockedProduct(tag, 40, place);
    vanTool('par', routeName, soda.id, '20');
    const dayFix = vanTool('out-day', routeName, place, mondayAhead(phone ? 3 : 2));
    const dayId = dayFix.dayId ?? '';

    // While there is signal: the phone is made ready.
    await page.goto(`/rep/days/${dayId}`);
    const panel = page.getByRole('region', { name: 'Working with no signal' });
    await expect(panel).toBeVisible({ timeout: 90_000 });
    await expect(async () => {
      await panel.getByRole('button', { name: 'Get ready for no signal' }).click();
      await expect(panel.getByTestId('van-ready')).toBeVisible({ timeout: 8000 });
    }).toPass({ timeout: 120_000 });
    await page.goto(`/rep/offline?day=${dayId}`);
    await expect(page.getByTestId('van-connection')).toContainText('Connected', { timeout: 60_000 });
    await expect(page.getByTestId('van-not-ready')).toHaveCount(0);
    await noNativeSelect(page);
    await noHorizontalScroll(page);
    await page.waitForTimeout(3000);

    // The signal is cut: the page says so and the rep visits and sells.
    await context.setOffline(true);
    await expect(page.getByTestId('van-connection')).toContainText('No signal', { timeout: 30_000 });
    const first = shops[0] ?? '';
    await page.getByRole('button', { name: `I am at ${first}` }).click();
    await page.getByRole('button', { name: `Sell to ${first}` }).click();
    const sell = page.getByRole('form', { name: `Sell to ${first}` });
    await sell.getByLabel(`Quantity of ${soda.name}`).fill('2');
    await expect(sell.getByTestId('offline-total')).toContainText('KES');
    await sell.getByLabel('Amount handed over').fill('1000000');
    await expect(sell.getByTestId('offline-change')).toContainText('Change to give');
    await noHorizontalScroll(page);
    await sell.getByRole('button', { name: 'Complete the sale' }).click();
    await expect(page.getByTestId('van-slip')).toContainText('Slip VAN-', { timeout: 30_000 });
    await page.getByRole('button', { name: `Finish the visit to ${first}` }).click();
    await page.getByRole('form', { name: `Finish ${first}` }).getByRole('button', { name: 'Finish the visit' }).click();
    await expect(page.getByTestId('van-status')).toContainText('3 things waiting to be sent', { timeout: 30_000 });

    // The signal returns: everything is sent in order and taken in.
    await context.setOffline(false);
    await expect(page.getByTestId('van-sent')).toContainText('was taken in', { timeout: 120_000 });
    await expect(page.getByTestId('van-status')).toContainText('Nothing waiting to be sent', { timeout: 60_000 });

    // The office's own screen shows the sale and the finished visit.
    await page.goto(`/admin/van-sales/days/${dayId}`);
    const visits = page.getByRole('list', { name: 'Visits in order' }).getByRole('listitem');
    await expect(visits.first()).toContainText('Done', { timeout: 90_000 });
  });
});
