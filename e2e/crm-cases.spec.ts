import { expect, test } from '@playwright/test';
import { resultIn } from './support/messages';
import { clickUntilVisible, noHorizontalScroll, noInnerHorizontalScroll, noNativeSelect, open } from './support/page';
import { pick } from './support/quotes';
import { crmCustomer } from './support/crm-fixture';

test.describe('CRM cases', () => {
  test('a case is opened, written on, held, resolved with a resolution, closed and opened again', async ({ page }, testInfo) => {
    test.slow();
    const tag = `${testInfo.project.name === 'phone' ? 'P' : 'D'}${String(Date.now()).slice(-7)}`;
    const shop = crmCustomer(tag);

    await open(page, '/admin/hub/crm', /CRM/);
    await expect(page.getByRole('link', { name: /Cases/ }).first()).toBeVisible({ timeout: 30_000 });
    await open(page, '/admin/crm/cases', 'Cases');
    await noNativeSelect(page);
    await noHorizontalScroll(page);

    await clickUntilVisible(page.getByRole('button', { name: 'Open a case' }), page.getByRole('dialog', { name: 'Open a case' }));
    const dialog = page.getByRole('dialog', { name: 'Open a case' });
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(resultIn(dialog, 'alert').filter({ hasText: /Choose the customer/ })).toBeVisible({ timeout: 30_000 });
    await pick(page, dialog.getByRole('combobox', { name: 'Customer' }), shop.name, shop.name);
    await pick(page, dialog.getByRole('combobox', { name: 'About', exact: true }), 'Damaged', /Damaged goods/);
    await dialog.getByLabel('Subject').fill(`Torn bags ${tag}`);
    if (testInfo.project.name === 'desktop') {
      const box = await dialog.getByRole('button', { name: 'Save' }).boundingBox();
      expect((box?.y ?? 9999) + (box?.height ?? 0)).toBeLessThanOrEqual(720);
    }
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('status').filter({ hasText: /The case CAS-.* was opened/ })).toBeVisible({ timeout: 30_000 });

    await page.getByRole('searchbox', { name: 'Search', exact: true }).fill(tag);
    const row = page.getByTestId('case-row').filter({ hasText: `Torn bags ${tag}` }).first();
    await expect(row).toBeVisible({ timeout: 30_000 });
    await expect(row).toContainText('New');
    await row.getByRole('button', { name: `Torn bags ${tag}` }).click();
    const panel = page.getByRole('dialog', { name: new RegExp(`Torn bags ${tag}`) });
    await expect(panel).toBeVisible({ timeout: 30_000 });

    // Writing on the case.
    const write = panel.getByRole('form', { name: 'Write on the case' });
    await write.getByLabel('What was said').fill('Rang the driver, he will bring new bags');
    await write.getByRole('button', { name: 'Add to the case' }).click();
    await expect(panel.getByRole('region', { name: 'What was said' })).toContainText('Rang the driver', { timeout: 30_000 });

    // Holding needs a reason; resolving needs a resolution.
    const move = panel.getByRole('form', { name: 'Move the case' });
    await pick(page, move.getByRole('combobox', { name: 'Move to' }), 'On hold', /On hold/);
    await move.getByRole('button', { name: 'Move' }).click();
    await expect(resultIn(panel, 'alert').filter({ hasText: /Say why the case is on hold/ })).toBeVisible({ timeout: 30_000 });
    await move.getByLabel('Why on hold').fill('Waiting for new stock');
    await move.getByRole('button', { name: 'Move' }).click();
    await expect(panel.getByText('Waiting for new stock').first()).toBeVisible({ timeout: 30_000 });

    await pick(page, move.getByRole('combobox', { name: 'Move to' }), 'Resolved', /^Resolved/);
    await pick(page, move.getByRole('combobox', { name: 'How it was resolved' }), 'Replaced', 'Replaced');
    await move.getByRole('button', { name: 'Move' }).click();
    await expect(panel.getByText('Resolved as')).toBeVisible({ timeout: 30_000 });

    await pick(page, move.getByRole('combobox', { name: 'Move to' }), 'Closed', /^Closed/);
    await move.getByRole('button', { name: 'Move' }).click();
    await expect(panel.getByText('Closed').first()).toBeVisible({ timeout: 30_000 });
    await pick(page, move.getByRole('combobox', { name: 'Move to' }), 'Open', /^Open/);
    await move.getByRole('button', { name: 'Move' }).click();
    await panel.getByRole('button', { name: 'Close', exact: true }).first().click();
    await expect(page.getByTestId('case-row').filter({ hasText: `Torn bags ${tag}` }).first()).toContainText(/opened again 1/, { timeout: 30_000 });
    await noInnerHorizontalScroll(page);
  });

  test('the settings keep case types, priorities and queues with their people', async ({ page }, testInfo) => {
    test.slow();
    const tag = `${testInfo.project.name === 'phone' ? 'P' : 'D'}${String(Date.now()).slice(-6)}`;
    await open(page, '/admin/settings/crm', 'CRM settings');
    await expect(page.getByRole('region', { name: 'Case types' })).toContainText('Damaged goods', { timeout: 30_000 });
    const types = page.getByRole('form', { name: 'Add to Case types' });
    await types.getByLabel('New').fill(`Recall ${tag}`);
    await types.getByRole('button', { name: 'Add' }).click();
    await expect(page.getByRole('status').filter({ hasText: `Recall ${tag} was added` })).toBeVisible({ timeout: 30_000 });
    const priorities = page.getByRole('form', { name: 'Add a priority' });
    await priorities.getByLabel('New priority').fill(`Urgent ${tag}`);
    await priorities.getByLabel('Rank').fill('0');
    await priorities.getByRole('button', { name: 'Add' }).click();
    await expect(page.getByRole('alert').filter({ hasText: /whole number from 1 to 99/ })).toBeVisible({ timeout: 30_000 });
    const queue = page.getByRole('form', { name: 'Add a queue' });
    await queue.getByLabel('New queue').fill(`Accounts ${tag}`);
    await queue.getByRole('button', { name: 'Add' }).click();
    await expect(page.getByRole('region', { name: `Queue Accounts ${tag}` })).toContainText('Nobody is named', { timeout: 30_000 });
    await noNativeSelect(page);
    await noHorizontalScroll(page);
  });
});
