import { expect, test } from '@playwright/test';
import { resultIn } from './support/messages';
import { noHorizontalScroll, noInnerHorizontalScroll, noNativeSelect, open } from './support/page';
import { pick } from './support/quotes';
import { crmCustomer } from './support/crm-fixture';

test.describe('CRM inbox', () => {
  test('an incoming text arrives, is attached to a customer, turned into a case and answered', async ({ page }, testInfo) => {
    test.slow();
    const tag = `${testInfo.project.name === 'phone' ? 'P' : 'D'}${String(Date.now()).slice(-7)}`;
    const shop = crmCustomer(tag);
    const number = `+2547${String(Date.now()).slice(-8)}`;

    // The provider's address is made in settings and shown once.
    await open(page, '/admin/settings/crm', 'CRM settings');
    const panel = page.getByRole('region', { name: 'Incoming addresses' });
    await expect(panel).toBeVisible({ timeout: 30_000 });
    await panel.getByRole('listitem').filter({ hasText: 'SMS' }).getByRole('button', { name: /Make (an|a new) address/ }).click();
    const shown = resultIn(panel, 'status');
    await expect(shown).toContainText('/api/crm/inbound/sms/', { timeout: 30_000 });
    const url = (await shown.locator('p.font-mono').innerText()).trim();

    const wrong = await page.request.post(url.replace(/\/[^/]+$/, '/not-the-secret-not-the-secret'), { form: { from: number, text: 'x' } });
    expect(wrong.status()).toBe(404);
    const posted = await page.request.post(url, { form: { from: number, text: `Are my bags ready ${tag}?`, id: `E2E-${tag}` } });
    expect(posted.status()).toBe(200);
    const twice = await page.request.post(url, { form: { from: number, text: `Are my bags ready ${tag}?`, id: `E2E-${tag}` } });
    expect(((await twice.json()) as { duplicate: boolean }).duplicate).toBe(true);

    await open(page, '/admin/crm/inbox', 'Inbox');
    await noNativeSelect(page);
    await noHorizontalScroll(page);
    await page.getByRole('searchbox', { name: 'Search', exact: true }).fill(number);
    const row = page.getByTestId('conversation-row').filter({ hasText: number }).first();
    await expect(row).toBeVisible({ timeout: 30_000 });
    await expect(row).toContainText('Not attached');
    await row.getByRole('button', { name: number }).click();
    const thread = page.getByRole('dialog', { name: new RegExp(number.replace('+', '\\+')) });
    await expect(thread.getByRole('region', { name: 'Messages' })).toContainText(`Are my bags ready ${tag}?`, { timeout: 30_000 });

    // Writing needs no customer: the person wrote first. With no SMS provider the refusal is in plain words and the message is kept as not sent.
    await thread.getByLabel('Your reply').fill('They will be ready on Thursday.');
    await thread.getByRole('button', { name: 'Send' }).click();
    await expect(resultIn(thread, 'alert').or(thread.getByText('Not sent'))).toBeVisible({ timeout: 30_000 });

    // Attach by choosing the customer; only then can a case be opened.
    const attach = thread.getByRole('form', { name: 'Attach to a customer' });
    await pick(page, attach.getByRole('combobox', { name: 'Attach to' }), shop.name, shop.name);
    await attach.getByRole('button', { name: 'Attach' }).click();
    const openCase = thread.getByRole('form', { name: 'Open a case' });
    await expect(openCase).toBeVisible({ timeout: 30_000 });
    await pick(page, openCase.getByRole('combobox', { name: 'Open a case about' }), 'Question', 'Question');
    await openCase.getByRole('button', { name: 'Open the case' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'A case was opened' })).toBeVisible({ timeout: 30_000 });
    await expect(thread.getByText(/^Case CAS-/)).toBeVisible({ timeout: 30_000 });
    await noInnerHorizontalScroll(page);
  });
});
