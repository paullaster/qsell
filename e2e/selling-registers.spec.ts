import { expect, test, type Locator, type Page } from '@playwright/test';
import { resultIn, saidIn } from './support/messages';
import { noHorizontalScroll, noInnerHorizontalScroll, noNativeSelect, open } from './support/page';
import { gotoAdmin } from './support/quotes';
import { holdOrderForApproval, makeProduct, makeProductByTheBox, makeSalesOrder, makeTradeCustomer, raiseOrderInvoice } from './support/storefront-fixtures';
import { openNewDocument, quickAdd, registerSearch, showEveryone, turnListOver } from './support/selling-kit';

/** Types into a picker and takes the first option the server found (the page is drawn before it is wired up, so try until it takes). */
async function pick(page: Page, field: Locator, text: string, option = new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))): Promise<void> {
  await expect(async () => {
    await field.click();
    await field.fill(text);
    await page.getByRole('option', { name: option }).first().click({ timeout: 4000 });
  }).toPass({ timeout: 60_000 });
}

const tagOf = (prefix: string, project: string): string => `${prefix}${String(Date.now()).slice(-6)}${project === 'phone' ? 'p' : 'd'}`;

test.describe('the sales order list', () => {
  test('is a worklist: today\'s orders, the person\'s own, newest first, with everyone\'s one tap away and a search that looks through every day', async ({ page }, testInfo) => {
    test.slow();
    const tag = tagOf('rg', testInfo.project.name);
    const customer = makeTradeCustomer(tag);
    const product = makeProduct(tag);
    const first = makeSalesOrder(customer, product);
    const theirs = makeSalesOrder(customer, product, 'other');
    const third = makeSalesOrder(customer, product);
    holdOrderForApproval(third);

    await open(page, '/admin/sales-orders', 'Sales orders');
    await noNativeSelect(page);
    await noHorizontalScroll(page);
    // It is for selling, not for reporting: no figures, no downloads, no panel of filters.
    await expect(page.getByLabel('Figures for this list')).toHaveCount(0);
    await expect(page.getByRole('group', { name: 'Download this list' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'More filters' })).toHaveCount(0);

    // Today, and the person's own: what another member of staff took is not here until it is asked for.
    await registerSearch(page).fill(customer);
    const rows = page.getByTestId('sales-order');
    await expect(rows).toHaveCount(2, { timeout: 30_000 });
    await expect(rows.nth(0)).toContainText(third);
    await expect(rows.nth(1)).toContainText(first);
    // The branch has a column of its own, not a line under the customer; the customer's number sits under their name.
    if (testInfo.project.name === 'desktop') await expect(page.getByRole('columnheader', { name: 'Branch' })).toBeVisible();
    await expect(rows.nth(0)).toContainText(`TRD-${tag}`.toUpperCase());
    await expect(page.getByText('Searching every day.')).toBeVisible();
    await expect(page.getByTestId('list-summary')).toContainText('2 sales orders found, on any day', { timeout: 30_000 });
    await showEveryone(page);
    await expect(rows).toHaveCount(3, { timeout: 30_000 });
    await expect(page.getByTestId('list-summary')).toContainText('3 sales orders', { timeout: 30_000 });
    await page.getByText('Mine', { exact: true }).click();
    await expect(rows).toHaveCount(2, { timeout: 30_000 });
    await expect(page.getByText(theirs)).toHaveCount(0);

    // The newest first turns to the oldest first with one button, and back.
    await turnListOver(page, 'Oldest first');
    await expect(rows.nth(0)).toContainText(first, { timeout: 30_000 });
    await turnListOver(page, 'Newest first');
    await expect(rows.nth(0)).toContainText(third, { timeout: 30_000 });

    // A view narrows at one tap; the held order is the one waiting for approval.
    await page.getByRole('button', { name: 'Waiting for approval', exact: true }).click();
    await expect(rows).toHaveCount(1, { timeout: 30_000 });
    await expect(rows.first()).toContainText(third);
    await expect(rows.first()).toContainText('Waiting for approval');
    await page.getByRole('button', { name: 'All', exact: true }).click();
    await expect(rows).toHaveCount(2, { timeout: 30_000 });

    // Without a search the list is the day's: another day has none of these, and Today brings it back.
    await registerSearch(page).fill('');
    await page.getByRole('button', { name: 'Previous day' }).click();
    await expect(page.getByTestId('list-summary')).toContainText(' on ', { timeout: 30_000 });
    await expect(page.getByText(third)).toHaveCount(0);
    await page.getByRole('button', { name: 'Today', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Today', exact: true })).toHaveCount(0);
    await expect(page.getByTestId('list-summary')).toContainText('today', { timeout: 30_000 });
    await expect(page.getByText(third)).toBeVisible({ timeout: 30_000 });
    await noHorizontalScroll(page);
    await noInnerHorizontalScroll(page);
  });
});

test.describe('the sales invoice list', () => {
  test('is the same worklist: today\'s invoices, newest first, with the invoices ticked and sent again together', async ({ page }, testInfo) => {
    test.slow();
    const tag = tagOf('il', testInfo.project.name);
    const customer = makeTradeCustomer(tag);
    const product = makeProduct(tag);
    const firstInvoice = raiseOrderInvoice(makeSalesOrder(customer, product));
    const secondInvoice = raiseOrderInvoice(makeSalesOrder(customer, product));
    const theirInvoice = raiseOrderInvoice(makeSalesOrder(customer, product, 'other'));

    await open(page, '/admin/sales-invoices', 'Sales invoices');
    await noNativeSelect(page);
    await noHorizontalScroll(page);
    await expect(page.getByLabel('Figures for this list')).toHaveCount(0);
    await registerSearch(page).fill(customer);
    const rows = page.getByTestId('sales-invoice');
    await expect(rows).toHaveCount(2, { timeout: 30_000 });
    await expect(rows.nth(0)).toContainText(secondInvoice);
    await expect(page.getByText(theirInvoice)).toHaveCount(0);
    await turnListOver(page, 'Oldest first');
    await expect(rows.nth(0)).toContainText(firstInvoice, { timeout: 30_000 });
    await turnListOver(page, 'Newest first');
    await expect(rows.nth(0)).toContainText(secondInvoice, { timeout: 30_000 });

    // A view narrows at one tap and says so when nothing matches.
    await page.getByRole('button', { name: 'Signing failed', exact: true }).click();
    await expect(page.getByText('No invoice matches that.')).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Unpaid', exact: true }).click();
    await expect(rows).toHaveCount(2, { timeout: 30_000 });
    await noHorizontalScroll(page);
    await noInnerHorizontalScroll(page);

    // The invoices are ticked and sent again together; the bar says how many, and what went.
    await rows.nth(0).getByRole('checkbox').check();
    await rows.nth(1).getByRole('checkbox').check();
    const bar = page.getByTestId('bulk-bar');
    await expect(bar).toContainText('2 invoices chosen');
    await bar.getByRole('button', { name: 'Send again by email (2)' }).click();
    await expect(resultIn(bar, 'status').filter({ hasText: '2 of 2 invoices were sent again' })).toBeVisible({ timeout: 90_000 });
    // Everything went, so nothing stays ticked; the answer can be closed.
    await bar.getByRole('button', { name: 'Close' }).click();
    await expect(page.getByTestId('bulk-bar')).toHaveCount(0);
  });
});

test.describe('invoicing from the order itself', () => {
  test('an order that cannot be invoiced yet says why, to the person who may invoice, and offers no button', async ({ page }, testInfo) => {
    test.slow();
    const tag = tagOf('ia', testInfo.project.name);
    const customer = makeTradeCustomer(tag);
    const orderNumber = makeSalesOrder(customer, makeProduct(tag));
    holdOrderForApproval(orderNumber);

    await gotoAdmin(page, '/admin/sales-orders', 'Sales orders');
    await registerSearch(page).fill(orderNumber);
    const row = page.getByTestId('sales-order').filter({ hasText: orderNumber });
    await expect(row).toHaveCount(1, { timeout: 30_000 });
    await expect(async () => {
      await row.locator('a[href^="/admin/orders/view/"]').first().click();
      await expect(page.getByRole('dialog', { name: `Sales order ${orderNumber}` })).toBeVisible({ timeout: 20_000 });
    }).toPass({ timeout: 120_000 });
    const panel = page.getByRole('dialog', { name: `Sales order ${orderNumber}` }).getByTestId('order-invoice-panel');
    await expect(panel).toBeVisible({ timeout: 60_000 });
    await expect(panel).toContainText('waiting for approval');
    await expect(panel.getByRole('button', { name: 'Raise the invoice' })).toHaveCount(0);
    await noHorizontalScroll(page);
  });
});

test.describe('the catalogue and the lines already on a document', () => {
  test('an item already on the document is shown in the unit it is held in, and the next entry starts in that unit', async ({ page }, testInfo) => {
    test.slow();
    const tag = tagOf('cu', testInfo.project.name);
    const customer = makeTradeCustomer(tag);
    const product = makeProductByTheBox(tag);
    const form = await openNewDocument(page, '/admin/sales-orders', 'New sales order');
    await pick(page, form.getByRole('combobox', { name: /Customer/ }), customer);

    // The item is added by the box from the catalogue.
    await quickAdd(form, product);
    const line = form.getByTestId('order-line');
    await expect(line).toHaveCount(1);
    await pick(page, line.getByRole('combobox', { name: /Unit of/ }), 'BOX', /BOX/);
    await expect(line.getByLabel(`Quantity of ${product}`)).toHaveValue('1');

    // The catalogue shows it as it is held: how many, and in which unit, and the unit box starts there.
    await form.getByRole('button', { name: 'Browse catalogue' }).click();
    const catalogue = page.getByRole('dialog', { name: 'Product catalogue' });
    await expect(catalogue).toBeVisible({ timeout: 30_000 });
    await catalogue.getByRole('searchbox', { name: /Search products/ }).fill(product);
    await expect(saidIn(catalogue, /Already here: 1 BOX/)).toBeVisible({ timeout: 30_000 });
    await expect(catalogue.getByRole('combobox', { name: `Unit of ${product}` })).toHaveValue('BOX');
    await noHorizontalScroll(page);

    // Adding more goes into the same line, in the same unit.
    await catalogue.getByRole('button', { name: `Add ${product}` }).click();
    await page.keyboard.press('Escape');
    await expect(form.getByTestId('order-line')).toHaveCount(1);
    await expect(line.getByLabel(`Quantity of ${product}`)).toHaveValue('2', { timeout: 30_000 });
  });
});
