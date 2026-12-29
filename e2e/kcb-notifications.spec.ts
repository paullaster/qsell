import { expect, test, type Page } from '@playwright/test';
import { resultIn } from './support/messages';
import { open } from './support/page';

const noHorizontalScroll = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

test.describe('KCB Buni payment notifications', () => {
  test('a new KCB provider says its key is missing, offers settings through pickers, and tells why there is no address yet', async ({ page }, testInfo) => {
    await open(page, '/admin/settings/payments', 'Payments');
    await page.getByRole('button', { name: 'Add a provider' }).click();
    const service = page.getByRole('combobox', { name: 'Payment service' });
    await service.click();
    await page.getByRole('option', { name: 'KCB (Buni)' }).click();
    // The database is shared by every test and both screen sizes, so this test names its own provider.
    const name = `KCB notices ${testInfo.project.name} ${String(Date.now())}`;
    await page.getByRole('textbox', { name: 'Name (optional)' }).fill(name);
    await page.getByRole('button', { name: 'Add provider', exact: true }).click();

    const panel = page.getByRole('form', { name: `Payment notification settings for ${name}` });
    await expect(panel).toBeVisible({ timeout: 30_000 });
    await expect(panel.getByText('KCB key not saved')).toBeVisible();
    await expect(panel.getByRole('combobox', { name: 'Signature' })).toHaveValue('RSA with SHA-256');
    await expect(panel.getByRole('combobox', { name: 'Once a payment arrives' })).toHaveValue('A person places it');
    await expect(page.locator('select')).toHaveCount(0);

    // The address carries a secret: it is shown only when asked for, and with no public address set it says what to do.
    await expect(panel.getByTestId('kcb-ipn-address')).toHaveCount(0);
    await panel.getByRole('button', { name: 'Show the notification address' }).click();
    await expect(resultIn(panel, 'alert').filter({ hasText: 'public address' })).toBeVisible();

    // The token address follows the API address unless the person says otherwise, and a different one must be https.
    const auth = page.getByRole('form', { name: `Auth base URL for ${name}` });
    await expect(auth.getByRole('checkbox', { name: /Same as the API base URL/ })).toBeChecked();
    await expect(auth.getByRole('textbox', { name: 'Auth base URL' })).toHaveCount(0);
    await auth.getByRole('checkbox', { name: /Same as the API base URL/ }).uncheck();
    await auth.getByRole('textbox', { name: 'Auth base URL' }).fill('http://accounts.example.test');
    await auth.getByRole('button', { name: 'Save auth base URL' }).click();
    await expect(resultIn(auth, 'alert').filter({ hasText: 'https' })).toBeVisible();
    await auth.getByRole('textbox', { name: 'Auth base URL' }).fill('https://accounts.example.test');
    await auth.getByRole('button', { name: 'Save auth base URL' }).click();
    await expect(resultIn(auth, 'status').filter({ hasText: 'Auth base URL saved' })).toBeVisible();

    await panel.getByRole('combobox', { name: 'Signature' }).click();
    await page.getByRole('option', { name: 'RSA with SHA-512' }).click();
    await panel.getByRole('button', { name: 'Save notification settings' }).click();
    await expect(resultIn(panel, 'status').filter({ hasText: 'KCB notification settings saved' })).toBeVisible();
    await noHorizontalScroll(page);
  });

  test('the notification address answers a request with no signature by refusing it, and never says why', async ({ request }) => {
    const reply = await request.post('/api/hooks/pay/ipn/00000000-0000-4000-8000-000000000000/not-a-secret', { data: { transactionReference: 'FT1' } });
    expect(reply.status()).toBe(404);
    expect(await reply.json()).toEqual({ transactionID: '', statusCode: '1', statusMessage: 'Not accepted' });
    const badId = await request.post('/api/hooks/pay/ipn/not-an-id/x', { data: {} });
    expect(badId.status()).toBe(404);
  });
});
