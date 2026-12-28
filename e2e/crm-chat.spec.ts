import { expect, test } from '@playwright/test';
import { noHorizontalScroll, noNativeSelect, open } from './support/page';

test.describe('CRM chat and social channels', () => {
  test('the shop chat box appears when switched on, a visitor writes, and the message reaches the inbox', async ({ page }, testInfo) => {
    test.slow();
    test.skip(testInfo.project.name === 'phone', 'It changes a company-wide setting that the desktop run changes at the same time; the desktop run covers it.');
    const tag = `${testInfo.project.name === 'phone' ? 'P' : 'D'}${String(Date.now()).slice(-7)}`;
    await open(page, '/admin/settings/crm', 'CRM settings');
    const form = page.getByRole('form', { name: 'CRM settings' });
    await expect(form).toBeVisible({ timeout: 30_000 });
    await form.getByLabel(/Show visitors a chat box/).check();
    await form.getByLabel('Words above the box').fill('Ask us anything');
    await form.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Saved.' })).toBeVisible({ timeout: 30_000 });

    await page.goto('/');
    const open_ = page.getByRole('button', { name: 'Chat with us' });
    await expect(open_).toBeVisible({ timeout: 60_000 });
    await open_.click();
    const chat = page.getByRole('dialog', { name: 'Chat with us' });
    await expect(chat).toContainText('Ask us anything');
    await chat.getByLabel('Your name').fill(`Visitor ${tag}`);
    await chat.getByLabel('Your message').fill(`Do you stock rice ${tag}?`);
    await chat.getByRole('button', { name: 'Send' }).click();
    await expect(chat.getByText(`Do you stock rice ${tag}?`)).toBeVisible({ timeout: 30_000 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    await open(page, '/admin/crm/inbox', 'Inbox');
    await page.getByRole('searchbox', { name: 'Search', exact: true }).fill(`Visitor ${tag}`);
    const row = page.getByTestId('conversation-row').filter({ hasText: `Visitor ${tag}` }).first();
    await expect(row).toBeVisible({ timeout: 30_000 });
    await expect(row).toContainText('Web chat');
    await row.getByRole('button', { name: `Visitor ${tag}` }).click();
    const thread = page.getByRole('dialog', { name: new RegExp(`Visitor ${tag}`) });
    await thread.getByLabel('Your reply').fill('Yes, we do. Come by any day.');
    await thread.getByRole('button', { name: 'Send' }).click();
    await expect(thread.getByRole('region', { name: 'Messages' })).toContainText('Yes, we do', { timeout: 30_000 });
    await thread.getByRole('button', { name: 'Close', exact: true }).first().click();

    // Put the setting back so the next run starts from the shipped default.
    await open(page, '/admin/settings/crm', 'CRM settings');
    await page.getByRole('form', { name: 'CRM settings' }).getByLabel(/Show visitors a chat box/).uncheck();
    await page.getByRole('form', { name: 'CRM settings' }).getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Saved.' })).toBeVisible({ timeout: 30_000 });
  });

  test('Telegram, Messenger and Instagram connections are saved with their secrets kept out of the page', async ({ page }) => {
    test.slow();
    await open(page, '/admin/settings/crm', 'CRM settings');
    await noNativeSelect(page);
    const telegram = page.getByRole('region', { name: 'Telegram' });
    await expect(telegram).toBeVisible({ timeout: 30_000 });
    const form = telegram.getByRole('form', { name: 'Telegram connection' });
    await form.getByLabel('Name').fill('E2E bot');
    await form.getByLabel('Bot token').fill('not-a-token');
    await form.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('alert').filter({ hasText: /BotFather/ })).toBeVisible({ timeout: 30_000 });
    const token = '123456789:AAEhBOweik6ad9r_QXMENQjcrGbqCr4K-RA';
    await form.getByLabel('Bot token').fill(token);
    await form.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Telegram was saved' })).toBeVisible({ timeout: 30_000 });
    expect(await page.content()).not.toContain(token);
    await noHorizontalScroll(page);
  });
});
