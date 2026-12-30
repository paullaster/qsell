import { saidIn } from './support/messages';
import { expect, test, type Page } from '@playwright/test';
import { pick } from './support/quotes';
import { clickUntilVisible, noHorizontalScroll, noNativeSelect } from './support/page';
import { longStatementCustomer } from './support/statement-fixture';
import { listCustomers } from './support/customer-list-fixture';

async function openCustomers(page: Page): Promise<void> {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    await page.goto('/admin/customers/list');
    try {
      const title = page.getByRole('heading', { name: 'Customers', level: 2 }).first();
      await expect(title).toBeVisible({ timeout: 30_000 });
      await expect
        .poll(
          () => title.evaluate((el) => Object.keys(el).some((k) => k.startsWith('__reactProps'))),
          { timeout: 30_000 },
        )
        .toBe(true);
      return;
    } catch (error) {
      if (attempt === 3) throw error;
    }
  }
}

test.describe('customers screen', () => {
  test('Customers opens a hub with List and Customer groups before the customer list', async ({
    page,
  }) => {
    await page.goto('/admin/customers');
    await expect(page.getByRole('heading', { name: 'Customers', level: 2 })).toBeVisible();
    // The sidebar has the same links; the hub's own are the last on the page.
    await expect(page.getByRole('link', { name: /^List/ }).last()).toHaveAttribute(
      'href',
      '/admin/customers/list',
    );
    await expect(page.getByRole('link', { name: /^Customer groups/ }).last()).toHaveAttribute(
      'href',
      '/admin/pricing/groups',
    );
    // A click before the page has hydrated is lost, so it is repeated until the page has moved.
    await expect(async () => {
      if (!page.url().endsWith('/admin/customers/list')) await page.getByRole('link', { name: /^List/ }).last().click({ timeout: 5_000 });
      await expect(page).toHaveURL(/\/admin\/customers\/list$/, { timeout: 10_000 });
    }).toPass({ timeout: 60_000 });
    await expect(page.getByRole('heading', { name: 'Customers', level: 2 })).toBeVisible();
  });

  test('a long statement loads as the person scrolls and downloads the whole period', async ({ page }, info) => {
    const who = longStatementCustomer(`${info.project.name}${String(Date.now()).slice(-6)}`);
    await openCustomers(page);
    await page.getByRole('searchbox', { name: 'Search', exact: true }).fill(who.number);
    await expect(async () => {
      if (/\/admin\/customers\/(list)?$/.test(page.url())) await page.getByRole('link', { name: who.name }).click({ timeout: 5_000 });
      await expect(page).toHaveURL(/\/admin\/customers\/(?!list$)[^/]+$/, { timeout: 10_000 });
    }).toPass({ timeout: 60_000 });
    await expect(page.getByRole('heading', { name: 'Statement of Account' })).toBeVisible({ timeout: 60_000 });

    // There is no "show more" button: the rest arrives as the end of the list comes into view.
    await expect(page.getByRole('button', { name: /show more transactions/i })).toHaveCount(0);
    const rows = page.locator('table:visible tbody tr, ul[aria-label="Statement of Account"]:visible > li');
    await expect(async () => {
      await page.mouse.wheel(0, 20_000);
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      expect(await rows.count()).toBeGreaterThanOrEqual(who.lines);
    }).toPass({ timeout: 60_000 });
    await expect(page.getByText('Loading more transactions…')).toHaveCount(0);

    // The file holds every transaction of the period, not only the rows that were loaded; a period of September holds 65.
    const csvAll = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download CSV' }).click();
    const all = await (await csvAll).createReadStream();
    const text: string = await new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      all.on('data', (c: Buffer) => chunks.push(c));
      all.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      all.on('error', reject);
    });
    expect(text.split(/\r?\n/).filter((l) => /^\d{2} (Aug|Sep) 2026,/.test(l)).length).toBe(who.lines);
    expect(text).toContain('Closing balance due');
  });

  test('the customer centre shows a customer statement and drills into each transaction', async ({
    page,
    isMobile,
  }) => {
    await openCustomers(page);
    await page.getByRole('searchbox', { name: 'Search', exact: true }).fill('E2E001');
    // A click before the page has hydrated is lost, so it is repeated until the page has moved.
    await expect(async () => {
      if (/\/admin\/customers\/(list)?$/.test(page.url())) await page.getByRole('link', { name: 'Alice Cash' }).click({ timeout: 5_000 });
      await expect(page).toHaveURL(/\/admin\/customers\/(?!list$)[^/]+$/, { timeout: 10_000 });
    }).toPass({ timeout: 60_000 });
    await expect(page.getByRole('heading', { name: 'Statement of Account' })).toBeVisible({ timeout: 60_000 });
    // No dates chosen means every transaction; the dates stay what the person chose and do not move as the list scrolls.
    await expect(page.getByLabel('Period from', { exact: true })).toHaveValue('');
    await expect(page.getByLabel('Period to', { exact: true })).toHaveValue('');
    await expect(page.getByText('Closing balance due').locator('visible=true').first()).toBeVisible();
    await expect(page.getByText('Balance brought forward').locator('visible=true').first()).toBeVisible();

    const pdfDownload = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download PDF' }).click();
    expect((await pdfDownload).suggestedFilename()).toMatch(/^customer-statement-.*\.pdf$/);
    await expect(page.getByRole('button', { name: 'Download CSV' })).toBeEnabled();
    const csvDownload = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download CSV' }).click();
    expect((await csvDownload).suggestedFilename()).toMatch(/^customer-statement-.*\.csv$/);

    if (!isMobile) {
      await expect(page.getByRole('columnheader', { name: 'Debit' })).toBeVisible();
      await expect(page.getByRole('columnheader', { name: 'Credit' })).toBeVisible();
      await expect(page.getByRole('columnheader', { name: 'Balance' })).toBeVisible();
      await expect(page.getByRole('columnheader', { name: 'Drilldown' })).toHaveCount(0);
    } else {
      await expect(page.getByText('Debit', { exact: true }).locator('visible=true').first()).toBeVisible();
      await expect(page.getByText('Credit', { exact: true }).locator('visible=true').first()).toBeVisible();
      await expect(page.getByText('Balance', { exact: true }).locator('visible=true').first()).toBeVisible();
    }
    await clickUntilVisible(
      page.getByRole('button', { name: /View details for Payment/ }).first(),
      page.getByRole('dialog', { name: /Transaction detail/ }),
    );
    const dialog = page.getByRole('dialog', { name: /Transaction detail/ });
    await expect(page.getByRole('link', { name: /Download receipt/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /Print receipt/ })).toBeVisible();
    await expect(dialog.getByText('Original amount', { exact: true }).first()).toBeVisible();
    await expect(dialog.getByRole('heading', { name: 'Related documents' })).toBeVisible();
    await expect(dialog.getByRole('link', { name: /^Open / })).not.toHaveCount(0);
    // What a payment was applied to depends on what the shard has already done: the seeded receipt is left
    // unapplied, so either the table of applications or the plain note that there are none is shown.
    const applications = isMobile
      ? dialog.getByText('Amount applied', { exact: true })
      : dialog.getByRole('columnheader', { name: 'Amount applied' });
    await expect(applications.or(saidIn(dialog, 'Nothing has been applied to this document.'))).toBeVisible();
    if (!isMobile) {
      await expect(dialog.getByRole('columnheader', { name: 'When' })).toBeVisible();
      await expect(dialog.getByRole('columnheader', { name: 'What happened' })).toBeVisible();
      await expect(dialog.getByRole('columnheader', { name: 'Reason / recorded by' })).toBeVisible();
    } else {
      await expect(dialog.getByText('Reason / recorded by', { exact: true }).first()).toBeVisible();
    }
    await expect(page.getByRole('heading', { name: 'History' })).toBeVisible();
    await page.getByRole('button', { name: 'Close' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);

    // The seeded customer has an invoice only when an earlier spec of this run has billed her, so the invoice view is
    // checked when there is one; its content is covered by the statement's integration tests.
    if ((await page.getByRole('button', { name: /View details for Invoice/ }).count()) > 0) {
      await clickUntilVisible(
        page.getByRole('button', { name: /View details for Invoice/ }).first(),
        dialog,
      );
      await expect(dialog.getByRole('heading', { name: 'Items sold' })).toBeVisible();
      await expect(dialog.getByText('Tax invoice:', { exact: false })).toBeVisible();
      await expect(dialog.getByRole('link', { name: 'Open tax invoice PDF' })).toBeVisible();
      await expect(dialog.getByRole('link', { name: /Open source sales order/ })).toBeVisible();
      if (!isMobile) {
        await expect(dialog.getByRole('columnheader', { name: 'Item' })).toBeVisible();
        await expect(dialog.getByRole('columnheader', { name: 'Quantity' })).toBeVisible();
        await expect(dialog.getByRole('columnheader', { name: 'Unit', exact: true })).toBeVisible();
        await expect(dialog.getByRole('columnheader', { name: 'Unit price' })).toBeVisible();
        await expect(dialog.getByRole('columnheader', { name: 'Discount' })).toBeVisible();
        await expect(dialog.getByRole('columnheader', { name: 'Line total' })).toBeVisible();
      } else {
        await expect(dialog.getByText('Line total', { exact: true })).toBeVisible();
      }
      await page.getByRole('button', { name: 'Close' }).click();
      await expect(page.getByRole('dialog')).toHaveCount(0);
    }
    await noHorizontalScroll(page);
  });

  test('the list is searched on the server, a customer is opened, changed from its edit page and deleted after asking', async ({
    page,
    isMobile,
  }, testInfo) => {
    const who = listCustomers(`${testInfo.project.name}${String(Date.now()).slice(-6)}`);
    await openCustomers(page);
    await noNativeSelect(page);
    // A phone shows the customers as cards, a wider screen as a table with a header row.
    const table = isMobile
      ? page.getByRole('list', { name: 'Customers' })
      : page.getByRole('table', { name: 'Customers' });
    const rows = isMobile ? table.getByRole('listitem') : table.getByRole('row');
    const header = isMobile ? 0 : 1;
    await expect(page.getByTestId('customer-row').first()).toBeVisible({ timeout: 30_000 });
    // A page is thirty at most; the rest comes when asked for.
    expect(await page.getByTestId('customer-row').count()).toBeLessThanOrEqual(30);

    // Text is searched in the database.
    const find = page.getByRole('searchbox', { name: 'Search', exact: true });
    await find.fill('E2E001');
    await expect(rows).toHaveCount(1 + header, { timeout: 30_000 });
    await find.fill('no-such-customer-zzz');
    await expect(page.getByText('No customer matches that.').locator('visible=true')).toBeVisible({ timeout: 30_000 });
    await find.fill(who.target.number);
    await expect(rows).toHaveCount(1 + header, { timeout: 30_000 });

    // Opening goes to the customer centre, which has the way into the card and the receipt.
    await expect(async () => {
      if (/\/admin\/customers\/(list)?$/.test(page.url())) await page.getByRole('link', { name: who.target.name }).click({ timeout: 5_000 });
      await expect(page).toHaveURL(/\/admin\/customers\/(?!list$)[^/]+$/, { timeout: 10_000 });
    }).toPass({ timeout: 60_000 });
    await expect(page.getByRole('button', { name: 'Back', exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Customer list' })).toHaveAttribute('href', '/admin/customers/list');
    await expect(page.getByRole('heading', { name: 'Customer information' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Statement and transactions' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Record a receipt' }).first()).toHaveAttribute('href', /\/admin\/finance\/receipts\/new\?customer=/);
    await expect(async () => {
      if (!page.url().endsWith('/edit')) await page.getByRole('link', { name: 'Edit customer' }).click({ timeout: 5_000 });
      await expect(page).toHaveURL(/\/admin\/customers\/[^/]+\/edit$/, { timeout: 10_000 });
    }).toPass({ timeout: 60_000 });
    const card = page.getByRole('form', { name: 'Customer card' });
    await expect(card.getByLabel('Credit limit')).toHaveValue('20000.00', { timeout: 30_000 });
    await card.getByLabel('Credit limit').fill('750');
    await card.getByRole('button', { name: 'Save customer' }).click();
    await expect(page).toHaveURL(/\/admin\/customers\/(?!list$)[^/]+$/, { timeout: 30_000 });

    // Deleting asks first, and "Keep it" changes nothing.
    await page.getByRole('link', { name: 'Edit customer' }).click();
    await expect(page).toHaveURL(/\/edit$/, { timeout: 30_000 });
    await expect(page.getByRole('form', { name: 'Customer card' }).getByLabel('Credit limit')).toHaveValue('750.00', { timeout: 30_000 });
    await clickUntilVisible(page.getByRole('button', { name: `Delete ${who.target.name}` }), page.getByRole('button', { name: 'Keep it' }));
    await page.getByRole('button', { name: 'Keep it' }).click();
    await expect(page).toHaveURL(/\/edit$/);
    await clickUntilVisible(page.getByRole('button', { name: `Delete ${who.target.name}` }), page.getByRole('button', { name: `Confirm: Delete ${who.target.name}` }));
    await page.getByRole('button', { name: `Confirm: Delete ${who.target.name}` }).click();
    await expect(page).toHaveURL(/\/admin\/customers\/list$/, { timeout: 30_000 });
    await page.getByRole('searchbox', { name: 'Search', exact: true }).fill(who.target.number);
    await expect(page.getByText('No customer matches that.').locator('visible=true')).toBeVisible({ timeout: 30_000 });
    await noHorizontalScroll(page);
  });

  test('profiles: one is made with a picker for its type, found and listed', async ({
    page,
    isMobile,
  }, testInfo) => {
    const code = `EP${testInfo.project.name.slice(0, 1).toUpperCase()}${String(Date.now()).slice(-6)}`;
    await openCustomers(page);
    await clickUntilVisible(
      page.getByRole('tab', { name: 'profiles' }),
      page.getByLabel('Search profiles'),
    );
    await page.getByRole('button', { name: 'New profile' }).click();
    const form = page.getByRole('form', { name: 'New profile' });
    await expect(form).toBeVisible();
    await noNativeSelect(page);
    await form.getByLabel('Code').fill(code);
    await form.getByLabel('Name', { exact: true }).fill(`Profile ${code}`);
    await pick(
      page,
      form.getByRole('combobox', { name: 'Account type' }),
      'Credit',
      /Credit \(pays later\)/,
    );
    await form.getByLabel('Credit limit').fill('900');
    await form.getByLabel('Payment terms (days)').fill('21');
    await form.getByRole('button', { name: 'Save profile' }).click();
    await expect(
      page.getByRole('status').filter({ hasText: `Profile ${code} saved.` }),
    ).toBeVisible({ timeout: 30_000 });
    await page.getByLabel('Search profiles').fill(code);
    const table = isMobile
      ? page.getByRole('list', { name: 'Customer profiles' })
      : page.getByRole('table', { name: 'Customer profiles' });
    await expect(isMobile ? table.getByRole('listitem') : table.getByRole('row')).toHaveCount(
      isMobile ? 1 : 2,
      { timeout: 30_000 },
    );
    await expect(table.getByText('21 days').first()).toBeVisible();
    await noHorizontalScroll(page);
  });
});
