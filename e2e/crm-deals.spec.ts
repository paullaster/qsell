import { expect, test } from '@playwright/test';
import { resultIn } from './support/messages';
import { inMenu } from './support/row-actions';
import { clickUntilVisible, noHorizontalScroll, noInnerHorizontalScroll, noNativeSelect, open } from './support/page';
import { pick } from './support/quotes';
import { crmCustomer } from './support/crm-fixture';

test.describe('CRM deals', () => {
  test('a deal is opened with its products, moved along, refuses to be won without an order, and is lost with a reason and opened again', async ({ page }, testInfo) => {
    test.slow();
    const tag = `${testInfo.project.name === 'phone' ? 'P' : 'D'}${String(Date.now()).slice(-7)}`;
    const shop = crmCustomer(tag);

    await open(page, '/admin/hub/crm', /CRM/);
    await expect(page.getByRole('link', { name: /Deals/ }).first()).toBeVisible({ timeout: 30_000 });
    await open(page, '/admin/crm/opportunities', 'Deals');
    await noNativeSelect(page);
    await noHorizontalScroll(page);

    await clickUntilVisible(page.getByRole('button', { name: 'Open a deal' }), page.getByRole('dialog', { name: 'Open a deal' }));
    const dialog = page.getByRole('dialog', { name: 'Open a deal' });
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(resultIn(dialog, 'alert').filter({ hasText: /Choose the customer/ })).toBeVisible({ timeout: 30_000 });
    await pick(page, dialog.getByRole('combobox', { name: 'Customer' }), shop.name, shop.name);
    await dialog.getByLabel('Deal name').fill(`Supply ${tag}`);
    await dialog.getByLabel('Expected value').fill('25000');
    await dialog.getByLabel('Expected to close').fill('2099-06-15');
    if (testInfo.project.name === 'desktop') {
      const box = await dialog.getByRole('button', { name: 'Save' }).boundingBox();
      expect((box?.y ?? 9999) + (box?.height ?? 0)).toBeLessThanOrEqual(720);
    }
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('status').filter({ hasText: `Supply ${tag} was opened` })).toBeVisible({ timeout: 30_000 });

    await page.getByRole('searchbox', { name: 'Search', exact: true }).fill(tag);
    const row = page.getByTestId('deal-row').filter({ hasText: `Supply ${tag}` }).first();
    await expect(row).toBeVisible({ timeout: 30_000 });
    await expect(row).toContainText('New');
    await expect(page.getByRole('region', { name: 'Forecast by month' })).toContainText('2099-06');

    await row.getByRole('button', { name: /^Move:/ }).click();
    const move = page.getByRole('dialog', { name: `Move Supply ${tag}` });
    await pick(page, move.getByRole('combobox', { name: 'Move to' }), 'Quoted', 'Quoted');
    await move.getByRole('button', { name: 'Move' }).click();
    await expect(page.getByTestId('deal-row').filter({ hasText: `Supply ${tag}` }).first()).toContainText('Quoted', { timeout: 30_000 });

    // Without an order a deal cannot be marked won: the button is not offered.
    await expect(page.getByTestId('deal-row').filter({ hasText: `Supply ${tag}` }).first().getByRole('button', { name: /^Mark won/ })).toHaveCount(0);

    await inMenu(page, page.getByTestId('deal-row').filter({ hasText: `Supply ${tag}` }).first(), 'Mark lost');
    const lost = page.getByRole('dialog', { name: `Supply ${tag} was lost` });
    await lost.getByRole('button', { name: 'Mark lost' }).click();
    await expect(resultIn(lost, 'alert').filter({ hasText: /Choose why|reason/ })).toBeVisible({ timeout: 30_000 });
    await pick(page, lost.getByRole('combobox', { name: 'Why' }), 'Price', /Price too high/);
    await lost.getByRole('button', { name: 'Mark lost' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'is marked lost' })).toBeVisible({ timeout: 30_000 });

    await page.getByRole('button', { name: 'Lost', exact: true }).click();
    const gone = page.getByTestId('deal-row').filter({ hasText: `Supply ${tag}` }).first();
    await expect(gone).toContainText('Price too high', { timeout: 30_000 });
    await gone.getByRole('button', { name: /^Reopen/ }).click();
    await expect(page.getByRole('status').filter({ hasText: 'is open again' })).toBeVisible({ timeout: 30_000 });
    await noInnerHorizontalScroll(page);
  });

  test('the settings keep pipelines, steps with their chances, and loss reasons', async ({ page }, testInfo) => {
    test.slow();
    const tag = `${testInfo.project.name === 'phone' ? 'P' : 'D'}${String(Date.now()).slice(-6)}`;
    await open(page, '/admin/settings/crm', 'CRM settings');
    const add = page.getByRole('form', { name: 'Add a pipeline' });
    await expect(page.getByRole('region', { name: 'Pipeline Sales' })).toBeVisible({ timeout: 30_000 });
    await add.getByLabel('New pipeline').fill(`Tenders ${tag}`);
    await add.getByRole('button', { name: 'Add' }).click();
    await expect(page.getByRole('status').filter({ hasText: `Tenders ${tag} was added` })).toBeVisible({ timeout: 30_000 });
    const card = page.getByRole('region', { name: `Pipeline Tenders ${tag}` });
    await card.getByRole('form', { name: `Add a step to Tenders ${tag}` }).getByLabel('New step').fill('Site visit');
    await card.getByRole('form', { name: `Add a step to Tenders ${tag}` }).getByRole('button', { name: 'Add a step' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Site visit was added' })).toBeVisible({ timeout: 30_000 });
    await card.getByLabel('Chance (%)').last().fill('150');
    await card.getByRole('button', { name: 'Save' }).first().click();
    await expect(page.getByRole('alert').filter({ hasText: /whole number from 0 to 100/ })).toBeVisible({ timeout: 30_000 });
    await noNativeSelect(page);
    await noHorizontalScroll(page);
  });
});
