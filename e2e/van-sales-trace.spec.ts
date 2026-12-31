import { saidIn } from './support/messages';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { payCashAtTheVan } from './support/van-pay';
import { noHorizontalScroll, noInnerHorizontalScroll } from './support/page';
import { gotoAdmin } from './support/quotes';
import { makePlace, setLedger, stockedProduct } from './support/stock-fixtures';
import { vanTool } from './support/van-fixtures';

test.beforeAll(() => {
  setLedger('on');
  vanTool('reset-rep', 'start');
});
test.afterAll(() => {
  vanTool('reset-rep', 'end');
  setLedger('off');
});

async function chooseFirst(page: Page, field: Locator, text = ''): Promise<void> {
  await expect(async () => {
    await field.click();
    if (text !== '') await field.fill(text);
    await page.getByRole('option').first().click({ timeout: 4000 });
  }).toPass({ timeout: 120_000 });
}

async function open(trigger: Locator, target: Locator): Promise<void> {
  await expect(async () => {
    await trigger.click();
    await expect(target).toBeVisible({ timeout: 3000 });
  }).toPass({ timeout: 120_000 });
}

/** A Monday some weeks ahead, so each project plans its day on a date of its own (the rep has one day a date). */
function mondayAhead(weeks: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + 7);
  while (d.getUTCDay() !== 1) d.setUTCDate(d.getUTCDate() + 1);
  d.setUTCDate(d.getUTCDate() + 7 * weeks);
  return d.toISOString().slice(0, 10);
}

test.describe('van sales: one day from plan to close', () => {
  test('the day is planned, loaded and sent out, the rep sells and skips the rest, comes back, unloads, the till is counted and the day is closed, and the report shows it', async ({ page }, testInfo) => {
    test.slow();
    const phone = testInfo.project.name === 'phone';
    const tag = `tr${String(Date.now()).slice(-6)}${phone ? 'p' : 'd'}`;
    const fixture = vanTool('day-route', tag, 'admin');
    const routeName = fixture.route ?? '';
    const shops = (fixture.shops ?? '').split('|');
    const place = `VTR${tag}`.toUpperCase();
    makePlace(place, `Trace warehouse ${tag}`);
    const soda = stockedProduct(tag, 40, place);
    vanTool('par', routeName, soda.id, '20');
    // Plan the day (the route's usual rep is this account) and load the van.
    await gotoAdmin(page, '/admin/van-sales/days', 'Van days');
    const plan = page.getByRole('form', { name: 'Plan a day' });
    await open(page.getByRole('button', { name: 'Plan a day' }), plan);
    await chooseFirst(page, plan.getByRole('combobox', { name: /Route/ }), routeName);
    const date = mondayAhead(phone ? 31 : 30);
    await plan.getByLabel('Date').fill(date);
    await plan.getByRole('button', { name: 'Plan the day' }).click();
    await expect(page).toHaveURL(/\/admin\/van-sales\/days\/[0-9a-f-]{36}$/, { timeout: 60_000 });
    await expect(page.getByRole('heading', { name: /^VDY-\d{2}-\d{8}$/, level: 2 })).toBeVisible({ timeout: 30_000 });
    const day = page.getByRole('region', { name: 'The day', exact: true });
    const send = page.getByRole('region', { name: 'Send the day out' });
    await expect(send).toContainText('Not ready');
    await expect(send).toContainText('The van has no stock yet');
    await expect(send.getByRole('button', { name: 'Send the day out' })).toBeDisabled();

    const planner = page.getByRole('region', { name: 'Make up the load' });
    await expect(planner).toBeVisible({ timeout: 60_000 });
    await chooseFirst(page, planner.getByRole('combobox', { name: /Load from/ }), `Trace warehouse ${tag}`);
    await expect(planner.getByLabel(`Load of ${soda.name}`)).toHaveValue('20', { timeout: 30_000 });
    await planner.getByRole('button', { name: 'Ask for the load' }).click();
    const cards = page.getByRole('list', { name: 'Loads of the day' }).locator(':scope > li');
    await expect(cards).toHaveCount(1, { timeout: 30_000 });
    await expect(async () => {
      if (await cards.first().getByRole('button', { name: 'Send it' }).isVisible()) await cards.first().getByRole('button', { name: 'Send it' }).click();
      await expect(cards.first()).toContainText('On its way to the van', { timeout: 4000 });
    }).toPass({ timeout: 60_000 });
    // This account is the rep, so it signs without a reason.
    await open(cards.first().getByRole('button', { name: 'Sign for the load' }), page.getByRole('form', { name: /^Sign for / }));
    const sign = page.getByRole('form', { name: /^Sign for / });
    await expect(sign.getByLabel('Why are you signing for the rep?')).toHaveCount(0);
    await sign.getByRole('button', { name: 'Sign for it' }).click();
    await expect(cards.first()).toContainText('Signed for', { timeout: 30_000 });
    await expect(cards.first().getByTestId('load-signed')).not.toContainText("on the rep's behalf");

    // Send the day out with the float counted into the till.
    await expect(send).toContainText('Ready to go', { timeout: 30_000 });
    await send.getByLabel(/Cash counted into the van/).fill('1500');
    await send.getByRole('button', { name: 'Send the day out' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'The day is out on the route' })).toBeVisible({ timeout: 30_000 });
    await expect(day).toContainText('Out on the route');
    await expect(page.getByRole('region', { name: 'Send the day out' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Cancel this day' })).toHaveCount(0);
    await expect(page.getByRole('list', { name: 'History' })).toContainText('The day went out on the route');

    const visits = page.getByRole('list', { name: 'Visits in order' }).getByRole('listitem');
    await expect(day).toContainText('Out on the route');

    // The first customer is sold to; the others are skipped with a reason.
    await expect(async () => {
      await page.getByRole('button', { name: `Arrive at ${shops[0] ?? ''}` }).click();
      await expect(visits.nth(0)).toContainText('At the customer', { timeout: 4000 });
    }).toPass({ timeout: 60_000 });
    await open(page.getByRole('button', { name: `Sell to ${shops[0] ?? ''}` }), page.getByRole('form', { name: `Sell to ${shops[0] ?? ''}` }));
    const sell = page.getByRole('form', { name: `Sell to ${shops[0] ?? ''}` });
    await chooseFirst(page, sell.getByRole('combobox', { name: /Add a product/ }), soda.name);
    await sell.getByLabel(`Quantity of ${soda.name}`).fill('2');
    await expect(sell.getByTestId('sale-total')).toContainText('Total KES', { timeout: 30_000 });
    await payCashAtTheVan(page, sell, '100000');
    await expect(page.getByRole('status').filter({ hasText: 'Change to give' })).toBeVisible({ timeout: 60_000 });
    const soldText = await page.getByRole('region', { name: 'Sales', exact: true }).getByTestId('day-sales-total').innerText();
    const sold = Number(/KES\s*([\d,]+\.\d{2})/.exec(soldText)?.[1]?.replace(/,/g, '') ?? Number.NaN);
    expect(sold).toBeGreaterThan(0);
    await page.getByRole('button', { name: `Finish the visit to ${shops[0] ?? ''}`, exact: true }).click();
    await expect(visits.nth(0)).toContainText('Done', { timeout: 30_000 });
    for (const shop of shops.slice(1)) {
      await expect(async () => {
        await page.getByRole('button', { name: `Skip ${shop}` }).click();
        await expect(page.getByRole('form', { name: `Skip ${shop}` })).toBeVisible({ timeout: 3000 });
      }).toPass({ timeout: 60_000 });
      const skip = page.getByRole('form', { name: `Skip ${shop}` });
      await skip.getByLabel('Why?').fill('Not visited today');
      await skip.getByRole('button', { name: 'Skip this customer' }).click();
      await expect(visits.nth(shops.indexOf(shop))).toContainText('Skipped', { timeout: 30_000 });
    }

    // Back, unload, and the warehouse receives exactly what was on the van.
    const end = page.getByRole('region', { name: 'End of the day', exact: true });
    await expect(end.getByTestId('back-problem')).toHaveCount(0);
    await end.getByRole('button', { name: 'I am back at the depot' }).click();
    await expect(day).toContainText('Back at the depot', { timeout: 30_000 });
    await end.getByRole('button', { name: 'Unload the van' }).click();
    await expect(cards).toHaveCount(2, { timeout: 30_000 });
    const unload = cards.filter({ hasText: 'Unload' });
    await expect(async () => {
      await unload.getByRole('button', { name: 'Receive at the warehouse' }).click();
      await expect(page.getByRole('form', { name: /^Receive / })).toBeVisible({ timeout: 3000 });
    }).toPass({ timeout: 60_000 });
    const receive = page.getByRole('form', { name: /^Receive / });
    await receive.getByLabel(`Counted ${soda.name}`).fill('18');
    await receive.getByRole('button', { name: 'Receive it' }).click();
    await expect(unload).toContainText('Received at the warehouse', { timeout: 30_000 });
    await end.getByRole('button', { name: 'Start settling the day' }).click();
    await expect(day).toContainText('Being counted', { timeout: 30_000 });

    // Nothing is short, so the only thing left is the till: the float and the cash sale.
    const settle = page.getByRole('region', { name: 'Settling the day', exact: true });
    await expect(settle.getByRole('list', { name: 'Shortages' }).getByRole('listitem')).toHaveCount(0);
    const count = page.getByRole('form', { name: 'Count the till' });
    await count.getByLabel('Cash counted in the till').fill(String(1500 + sold));
    await count.getByRole('button', { name: 'Close the till' }).click();
    await expect(settle.getByTestId('till-closed')).toContainText('Counted and closed', { timeout: 60_000 });
    await settle.getByRole('button', { name: 'Close the day' }).click();
    await expect(day).toContainText('Closed', { timeout: 30_000 });
    await noHorizontalScroll(page);
    await noInnerHorizontalScroll(page);

    // The closed day is in the report, with what it sold.
    await page.goto('/admin/reports/van-sales');
    await expect(page.getByRole('heading', { name: 'Van sales report' })).toBeVisible({ timeout: 90_000 });
    const period = page.getByRole('form', { name: 'Period' });
    const rows = phone ? page.getByTestId('report-card') : page.getByTestId('report-row');
    await expect(async () => {
      await period.getByLabel('From').fill(date);
      await period.getByLabel('To').fill(date);
      await expect(period.getByLabel('From')).toHaveValue(date, { timeout: 2000 });
      await period.getByRole('button', { name: 'Route' }).click();
      await expect(period.getByRole('button', { name: 'Route' })).toHaveAttribute('aria-pressed', 'true', { timeout: 2000 });
      await period.getByRole('button', { name: 'Show' }).click();
      await expect(rows.filter({ hasText: routeName })).toHaveCount(1, { timeout: 8000 });
    }).toPass({ timeout: 120_000 });
    await expect(rows.filter({ hasText: routeName })).toContainText(sold.toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));

    // Commission: switched on, a rule for every rep, worked out for the closed day, approved and recorded as paid.
    await page.goto('/admin/van-sales/commission');
    await expect(page.getByRole('region', { name: 'Commission switch' })).toBeVisible({ timeout: 90_000 });
    const kes = (n: number) => n.toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const switchBox = page.getByRole('region', { name: 'Commission switch' });
    if (await switchBox.getByRole('button', { name: 'Switch commission on' }).isVisible()) {
      await expect(async () => {
        await chooseFirst(page, switchBox.getByRole('combobox', { name: /Reason/ }));
        await switchBox.getByRole('button', { name: 'Switch commission on' }).click({ timeout: 3000 });
        await expect(switchBox.getByRole('button', { name: 'Switch commission off' })).toBeVisible({ timeout: 8000 });
      }).toPass({ timeout: 120_000 });
    }
    const rule = page.getByRole('form', { name: 'Set a rule' });
    await expect(async () => {
      await rule.getByLabel('Percent of sales').fill('10');
      await expect(rule.getByLabel('Percent of sales')).toHaveValue('10', { timeout: 2000 });
      await chooseFirst(page, rule.getByRole('combobox', { name: /Reason/ }));
      await rule.getByRole('button', { name: 'Save the rule' }).click({ timeout: 3000 });
      await expect(page.getByTestId('rule').filter({ hasText: '10% of sales' })).toHaveCount(1, { timeout: 8000 });
    }).toPass({ timeout: 120_000 });
    const work = page.getByRole('form', { name: 'Work out commission' });
    await expect(async () => {
      await work.getByLabel('From').fill(date);
      await work.getByLabel('To').fill(date);
      await expect(work.getByLabel('From')).toHaveValue(date, { timeout: 2000 });
      await work.getByRole('button', { name: 'Work it out' }).click({ timeout: 3000 });
      await expect(saidIn(work, 'Worked out 1 day')).toBeVisible({ timeout: 8000 });
    }).toPass({ timeout: 120_000 });
    const earnedLine = page.getByTestId('commission-line').filter({ hasText: date });
    await expect(earnedLine).toContainText(`KES ${kes(sold / 10)}`);
    await expect(earnedLine).toContainText('Earned');
    await page.getByRole('button', { name: /^Approve 1 day/ }).click();
    await expect(earnedLine).toContainText('Approved', { timeout: 30_000 });
    const pay = page.getByRole('form', { name: /^Record payment to / });
    await pay.getByLabel('Reference of the payment').fill('MP-TRACE-1');
    await pay.getByRole('button', { name: /^Record payment of/ }).click();
    await expect(earnedLine).toContainText('Paid, reference MP-TRACE-1', { timeout: 30_000 });
    await noHorizontalScroll(page);
    await noInnerHorizontalScroll(page);
  });
});
