import { expect, test, type Locator, type Page } from '@playwright/test';
import { resultIn } from './support/messages';
import { clickUntilVisible, noHorizontalScroll, noInnerHorizontalScroll, noNativeSelect, open } from './support/page';

/** A step kept in a row's three-dot menu: open the menu, check it sits inside the window, press the step. */
async function inMenu(page: Page, row: Locator, name: string): Promise<void> {
  await row.getByRole('button', { name: /^More actions/ }).click();
  const menu = page.getByRole('menu');
  await expect(menu).toBeVisible();
  const box = await menu.boundingBox();
  const size = page.viewportSize();
  expect(box !== null && size !== null && box.x >= 0 && box.y >= 0 && box.x + box.width <= size.width && box.y + box.height <= size.height).toBe(true);
  await menu.getByRole('menuitem', { name }).click();
}

test.describe('CRM leads', () => {
  test('a lead is added, refused as a duplicate, followed up, set aside, listed from a paste and made a customer', async ({ page }, testInfo) => {
    test.slow();
    const tag = `${testInfo.project.name === 'phone' ? 'P' : 'D'}${String(Date.now()).slice(-7)}`;
    const digits = String(Date.now()).slice(-8);
    const phone = `07${digits}`;

    await open(page, '/admin/hub/crm', /CRM/);
    await expect(page.getByRole('link', { name: /Leads/ }).first()).toBeVisible({ timeout: 30_000 });
    await open(page, '/admin/crm/leads', 'Leads');
    await noNativeSelect(page);
    await noHorizontalScroll(page);

    // Adding: the form and its Save button fit the window; a lead needs a way to be reached.
    await clickUntilVisible(page.getByRole('button', { name: 'Add a lead' }), page.getByRole('dialog', { name: 'Add a lead' }));
    const dialog = page.getByRole('dialog', { name: 'Add a lead' });
    await dialog.getByLabel('Name', { exact: true }).fill(`Achieng ${tag}`);
    const save = dialog.getByRole('button', { name: 'Save' });
    if (testInfo.project.name === 'desktop') {
      const box = await save.boundingBox();
      expect((box?.y ?? 9999) + (box?.height ?? 0)).toBeLessThanOrEqual(720);
    }
    await save.click();
    await expect(resultIn(dialog, 'alert').filter({ hasText: /phone number or an email/ })).toBeVisible({ timeout: 30_000 });
    await dialog.getByLabel('Phone or WhatsApp number').fill(phone);
    await dialog.getByLabel('What they want').fill('Maize flour');
    await save.click();
    await expect(page.getByRole('status').filter({ hasText: `Achieng ${tag} was added` })).toBeVisible({ timeout: 30_000 });
    await page.getByRole('searchbox', { name: 'Search', exact: true }).fill(tag);
    const row = page.getByTestId('lead-row').filter({ hasText: `Achieng ${tag}` }).first();
    await expect(row).toBeVisible({ timeout: 30_000 });
    await expect(row).toContainText('New');

    // The same number cannot be added twice.
    await clickUntilVisible(page.getByRole('button', { name: 'Add a lead' }), page.getByRole('dialog', { name: 'Add a lead' }));
    await dialog.getByLabel('Name', { exact: true }).fill(`Second ${tag}`);
    await dialog.getByLabel('Phone or WhatsApp number').fill(phone);
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(resultIn(dialog, 'alert').filter({ hasText: `Achieng ${tag}` })).toBeVisible({ timeout: 30_000 });
    await dialog.getByRole('button', { name: 'Cancel' }).click();

    // Follow-up states.
    await inMenu(page, row, 'Mark contacted');
    await expect(page.getByRole('status').filter({ hasText: 'is marked contacted' })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('lead-row').filter({ hasText: `Achieng ${tag}` }).first()).toContainText('Contacted');

    // Setting aside needs the words.
    await inMenu(page, page.getByTestId('lead-row').filter({ hasText: `Achieng ${tag}` }).first(), 'Not a fit');
    const why = page.getByRole('dialog', { name: /is not a fit/ });
    await why.getByRole('button', { name: 'Set aside' }).click();
    await expect(resultIn(why, 'alert').filter({ hasText: /Say why/ })).toBeVisible({ timeout: 30_000 });
    await why.getByLabel('Why not').fill('Too far away');
    await why.getByRole('button', { name: 'Set aside' }).click();
    await expect(page.getByTestId('lead-row').filter({ hasText: `Achieng ${tag}` }).first()).toContainText('Disqualified', { timeout: 30_000 });
    await inMenu(page, page.getByTestId('lead-row').filter({ hasText: `Achieng ${tag}` }).first(), 'Reopen');
    await expect(page.getByTestId('lead-row').filter({ hasText: `Achieng ${tag}` }).first()).toContainText('New', { timeout: 30_000 });

    // A pasted list: the good lines go in, the bad one is reported by its line number.
    await page.getByRole('button', { name: 'Paste a list' }).click();
    const paste = page.getByRole('dialog', { name: 'Paste a list of leads' });
    await paste.getByLabel('The list').fill(`Wafula ${tag},07${String(Number(digits) + 1).padStart(8, '0')}\nNobody ${tag}\nOmondi ${tag},07${String(Number(digits) + 2).padStart(8, '0')}`);
    await expect(paste.getByText(/2 lines look right, 1 to fix/)).toBeVisible();
    await paste.getByRole('button', { name: 'Add the leads' }).click();
    await expect(resultIn(paste, 'status').filter({ hasText: /2 added, 1 not taken/ })).toBeVisible({ timeout: 30_000 });
    await expect(resultIn(paste, 'status').filter({ hasText: 'Line 2' })).toBeVisible();
    await paste.getByRole('button', { name: 'Close' }).first().click();
    await expect(page.getByTestId('lead-row').filter({ hasText: `Wafula ${tag}` }).first()).toBeVisible({ timeout: 30_000 });

    // Making a customer: the lead now links to its card.
    await page.getByTestId('lead-row').filter({ hasText: `Achieng ${tag}` }).first().getByRole('button', { name: /^Make a customer/ }).click();
    const convert = page.getByRole('dialog', { name: `Make Achieng ${tag} a customer` });
    await convert.getByRole('button', { name: 'Make a new customer' }).click();
    await expect(page.getByRole('status').filter({ hasText: /is now the customer/ })).toBeVisible({ timeout: 30_000 });
    const done = page.getByTestId('lead-row').filter({ hasText: `Achieng ${tag}` }).first();
    await expect(done).toContainText('Became a customer');
    await expect(done.getByRole('link', { name: 'Open the customer' })).toBeVisible();
    await noInnerHorizontalScroll(page);
  });

  test('the settings keep lead sources and scoring rules', async ({ page }, testInfo) => {
    test.slow();
    const tag = `${testInfo.project.name === 'phone' ? 'P' : 'D'}${String(Date.now()).slice(-6)}`;
    await open(page, '/admin/settings/crm', 'CRM settings');
    await noNativeSelect(page);
    const add = page.getByRole('form', { name: 'Add a lead source' });
    await expect(page.getByRole('region', { name: 'Lead sources' })).toContainText('Web shop', { timeout: 30_000 });
    await add.getByLabel('New source').fill(`Fair ${tag}`);
    await add.getByRole('button', { name: 'Add' }).click();
    await expect(page.getByRole('status').filter({ hasText: `Fair ${tag} was added` })).toBeVisible({ timeout: 30_000 });
    await add.getByLabel('New source').fill(`fair ${tag}`);
    await add.getByRole('button', { name: 'Add' }).click();
    await expect(page.getByRole('alert').filter({ hasText: /already a source/ })).toBeVisible({ timeout: 30_000 });
    await noHorizontalScroll(page);
  });
});
