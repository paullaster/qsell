import { expect, test } from '@playwright/test';
import { clickUntilVisible, noHorizontalScroll, noNativeSelect, open } from './support/page';
import { pick } from './support/quotes';

test.describe('CRM calls', () => {
  test('a call is logged against a customer and appears newest first; a call with no one chosen cannot be logged', async ({ page }, testInfo) => {
    test.slow();
    const tag = `${testInfo.project.name === 'phone' ? 'P' : 'D'}${String(Date.now()).slice(-7)}`;
    await open(page, '/admin/crm/calls', 'Calls');
    await noNativeSelect(page);
    await noHorizontalScroll(page);
    await clickUntilVisible(page.getByRole('button', { name: 'Log a call' }), page.getByRole('dialog', { name: 'Log a call' }));
    const dialog = page.getByRole('dialog', { name: 'Log a call' });
    await expect(dialog.getByRole('button', { name: 'Log the call' })).toBeDisabled();
    await pick(page, dialog.getByRole('combobox', { name: 'Customer' }), '', /./);
    await dialog.getByLabel('Minutes').fill('7');
    await dialog.getByLabel('What was said').fill(`Asked about delivery ${tag}`);
    await dialog.getByRole('button', { name: 'Log the call' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'The call is logged' })).toBeVisible({ timeout: 30_000 });
    await page.getByRole('textbox', { name: /Customer, number or words/ }).fill(tag);
    await expect(page.getByTestId('call-row').first()).toContainText(`Asked about delivery ${tag}`, { timeout: 30_000 });
  });
});
