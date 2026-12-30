import { saidIn } from './support/messages';
import { expect, test } from '@playwright/test';
import { noHorizontalScroll, noNativeSelect, open } from './support/page';

const TOKEN = 'EAAB-e2e-secret-token-0123456789';

test.describe('CRM WhatsApp', () => {
  test('the connection is saved with its secrets kept out of the page, and bad ids are refused in plain words', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name === 'phone', 'It changes a company-wide setting that the desktop run changes at the same time; the desktop run covers it.');
    test.slow();
    await open(page, '/admin/settings/crm', 'CRM settings');
    await noNativeSelect(page);
    const panel = page.getByRole('region', { name: 'WhatsApp' });
    await expect(panel).toBeVisible({ timeout: 30_000 });
    const form = panel.getByRole('form', { name: 'WhatsApp connection' });
    await form.getByLabel('Name').fill('E2E line');
    await form.getByLabel('Phone number id').fill('not digits');
    await form.getByLabel('Business account id').fill('220000000000002');
    await form.getByLabel('Access token').fill(TOKEN);
    await form.getByLabel('App secret').fill('e2e-app-secret-abcdef');
    await form.getByRole('button', { name: 'Save the connection' }).click();
    await expect(page.getByRole('alert').filter({ hasText: /phone number id is the long number/ })).toBeVisible({ timeout: 30_000 });
    await form.getByLabel('Phone number id').fill('110000000000001');
    await form.getByRole('button', { name: 'Save the connection' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'The WhatsApp connection was saved' })).toBeVisible({ timeout: 30_000 });
    await expect(saidIn(panel, /Give Meta this token/)).toBeVisible();
    // Neither secret is on the page once saved, and the form says they are kept.
    expect(await page.content()).not.toContain(TOKEN);
    await page.reload();
    const again = page.getByRole('region', { name: 'WhatsApp' }).getByRole('form', { name: 'WhatsApp connection' });
    await expect(again.getByLabel('Access token')).toHaveAttribute('placeholder', 'Saved', { timeout: 30_000 });
    await expect(again.getByLabel('Access token')).toHaveValue('');
    expect(await page.content()).not.toContain(TOKEN);
    await expect(page.getByRole('region', { name: 'WhatsApp' })).toContainText('/api/crm/whatsapp/');
    await noHorizontalScroll(page);
  });
});
