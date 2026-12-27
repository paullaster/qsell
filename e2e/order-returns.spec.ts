import { execFileSync } from 'node:child_process';
import { expect, test, type Page } from '@playwright/test';
import { e2eEnvironment } from './support/env';
import { noHorizontalScroll, noNativeSelect } from './support/page';
import { pick } from './support/quotes';

function invoicedOrder(
  tag: string,
  quantity: number,
  issued: number,
  returned = 0,
): { id: string; number: string } {
  const output = execFileSync(
    'pnpm',
    [
      'exec',
      'tsx',
      'e2e/support/order-return-fixture.ts',
      tag,
      String(quantity),
      String(issued),
      String(returned),
    ],
    { env: { ...process.env, ...e2eEnvironment() }, encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 },
  );
  const line = output.split('\n').find((l) => l.startsWith('FIXTURE '));
  if (line === undefined)
    throw new Error(`the order fixture printed nothing usable: ${output.slice(-500)}`);
  return JSON.parse(line.slice('FIXTURE '.length)) as { id: string; number: string };
}

/** The order's own page: its title is a level-one heading, and clicks wait until the page is wired up. */
async function openOrder(page: Page, order: { id: string; number: string }): Promise<void> {
  await page.goto(`/admin/orders/view/${order.id}`).catch(() => undefined);
  const title = page.getByRole('heading', { name: new RegExp(order.number), level: 1 }).first();
  await expect(title).toBeVisible({ timeout: 90_000 });
  await expect
    .poll(
      () =>
        title
          .evaluate((el) => Object.keys(el).some((k) => k.startsWith('__reactProps')))
          .catch(() => false),
      { timeout: 60_000 },
    )
    .toBe(true);
}

test.describe('returns and cancelling an invoiced order', () => {
  test('goods that left the store can be returned, never more than went out', async ({
    page,
  }, testInfo) => {
    test.slow();
    const order = invoicedOrder(`r${testInfo.project.name}${testInfo.retry}`, 10, 6);
    await openOrder(page, order);
    await page.getByRole('button', { name: 'Return goods' }).dispatchEvent('click');
    const how = page.getByLabel('Returnable widget: how many come back');
    await expect(how).toBeVisible({ timeout: 60_000 });
    // The unit has a column of its own on a wide screen, and its own labelled line on a card.
    const returns = page.getByRole('region', { name: 'Returns' });
    if (testInfo.project.name === 'desktop')
      await expect(returns.getByRole('columnheader', { name: 'Unit', exact: true })).toBeVisible();
    else
      await expect(
        returns.getByText('Unit', { exact: true }).locator('visible=true'),
      ).toBeVisible();
    await noNativeSelect(page);
    await how.fill('9');
    await expect(page.getByText(/Returnable widget: at most 6 can come back/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Accept the return' })).toBeDisabled();
    await how.fill('2');
    await pick(
      page,
      page.getByRole('combobox', { name: 'Reason', exact: true }),
      'changed',
      'I changed my mind',
    );
    await noHorizontalScroll(page);
    await page.getByRole('button', { name: 'Accept the return' }).dispatchEvent('click');
    // The shipped rule credits once the goods are counted in: accepting asks for the goods and issues no credit note yet.
    await expect(
      page.getByText(/Accepted\. The credit note is issued once the goods are counted back in/),
    ).toBeVisible({
      timeout: 60_000,
    });
    await expect(page.getByText(/Returnable widget/).first()).toBeVisible();
  });

  test('an order nothing has left says to cancel it, and cancelling credits the invoice', async ({
    page,
  }, testInfo) => {
    test.slow();
    const order = invoicedOrder(`c${testInfo.project.name}${testInfo.retry}`, 4, 0);
    await openOrder(page, order);
    await expect(
      page.getByText(/Nothing on this order has left the store yet\. Cancel the order instead\./),
    ).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole('button', { name: 'Return goods' })).toHaveCount(0);
    await page
      .getByRole('button', {
        name: `Cancel order ${order.number} and return its stock`,
        exact: true,
      })
      .dispatchEvent('click');
    await page
      .getByRole('button', {
        name: `Confirm: Cancel order ${order.number} and return its stock`,
        exact: true,
      })
      .dispatchEvent('click');
    await expect(
      page.getByText(/This order is closed, so nothing can be returned on it\./),
    ).toBeVisible({ timeout: 60_000 });
    // The credit note that cancelled it is listed with the order, with its reason.
    await expect(page.getByText(/KES 400\.00 · Order cancelled/).first()).toBeVisible({
      timeout: 60_000,
    });
  });

  test('an order with goods already out cannot be cancelled and points to Return goods', async ({
    page,
  }, testInfo) => {
    test.slow();
    const order = invoicedOrder(`k${testInfo.project.name}${testInfo.retry}`, 4, 3);
    await openOrder(page, order);
    await page
      .getByRole('button', {
        name: `Cancel order ${order.number} and return its stock`,
        exact: true,
      })
      .dispatchEvent('click');
    await page
      .getByRole('button', {
        name: `Confirm: Cancel order ${order.number} and return its stock`,
        exact: true,
      })
      .dispatchEvent('click');
    await expect(page.getByRole('alert').filter({ hasText: /Return goods/ })).toBeVisible({
      timeout: 60_000,
    });
    await expect(page.getByRole('button', { name: 'Return goods' })).toBeVisible();
  });

  test('the rule for when a return is credited is on the Return requests screen', async ({
    page,
  }) => {
    await page.goto('/admin/sales-returns/requests').catch(() => undefined);
    const card = page.getByRole('region', { name: 'When a return is credited' });
    await expect(card).toBeVisible({ timeout: 90_000 });
    await expect(card.getByRole('combobox', { name: 'A return is credited' })).toBeVisible();
    await noNativeSelect(page);
    await noHorizontalScroll(page);
  });

  test('an order whose goods came back says so on its own page and in the orders list', async ({
    page,
  }, testInfo) => {
    test.slow();
    const order = invoicedOrder(`b${testInfo.project.name}${testInfo.retry}`, 10, 10, 4);
    await openOrder(page, order);
    await expect(page.getByTestId('order-summary').getByText('Partly returned')).toBeVisible({
      timeout: 60_000,
    });
    await page.goto('/admin/orders').catch(() => undefined);
    const search = page.getByLabel('Search orders');
    await expect(search).toBeVisible({ timeout: 90_000 });
    await search.fill(order.number);
    await expect(page.getByText('Partly returned').locator('visible=true').first()).toBeVisible({ timeout: 60_000 });
    await noHorizontalScroll(page);
  });
});
