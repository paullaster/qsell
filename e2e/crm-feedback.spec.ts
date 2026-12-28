import { expect, test } from '@playwright/test';
import { clickUntilVisible, noHorizontalScroll, noInnerHorizontalScroll, noNativeSelect, open } from './support/page';
import { pick } from './support/quotes';
import { crmCustomer } from './support/crm-fixture';

test.describe('CRM surveys and assessments', () => {
  test('a survey is written, a link is made for a customer, the customer answers it once, and the answer is listed', async ({ page, browser }, testInfo) => {
    test.slow();
    const tag = `${testInfo.project.name === 'phone' ? 'P' : 'D'}${String(Date.now()).slice(-7)}`;
    const shop = crmCustomer(tag);

    await open(page, '/admin/settings/crm', 'CRM settings');
    await noNativeSelect(page);
    await page.getByRole('button', { name: 'New set of questions' }).click();
    const editor = page.getByRole('dialog', { name: 'New set of questions' });
    const set = editor.getByRole('form', { name: 'Set of questions' });
    await set.getByLabel('Name').fill(`After a visit ${tag}`);
    await set.getByLabel('Question 1').fill('How satisfied were you?');
    await set.getByRole('button', { name: 'Save' }).click();
    await set.getByLabel('Open a case at or below (%)').fill('50');
    await set.getByLabel('Words sent with the link').fill('No link here');
    await set.getByRole('button', { name: 'Save' }).click();
    await expect(editor.getByRole('alert')).toContainText(/write \{link\}/, { timeout: 30_000 });
    await set.getByLabel('Words sent with the link').fill('How did we do? {link}');
    await set.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('status').filter({ hasText: `After a visit ${tag} was saved` })).toBeVisible({ timeout: 30_000 });

    await open(page, '/admin/crm/feedback', 'Feedback');
    await noHorizontalScroll(page);
    await clickUntilVisible(page.getByRole('button', { name: 'Send a survey' }), page.getByRole('dialog', { name: 'Send a survey' }));
    const dialog = page.getByRole('dialog', { name: 'Send a survey' });
    await pick(page, dialog.getByRole('combobox', { name: 'Survey' }), `After a visit ${tag}`, new RegExp(`After a visit ${tag}`));
    await pick(page, dialog.getByRole('combobox', { name: 'Customer' }), shop.name, shop.name);
    await pick(page, dialog.getByRole('combobox', { name: 'How' }), 'Give the link', /Give the link/);
    await dialog.getByRole('button', { name: 'Send' }).click();
    const link = dialog.getByRole('status').locator('p.font-mono');
    await expect(link).toContainText('/survey/', { timeout: 30_000 });
    const url = (await link.innerText()).trim();
    await dialog.getByRole('button', { name: 'Done' }).click();

    // The customer opens the link in a browser of their own, with no sign-in, and answers.
    const guest = await browser.newContext();
    const answer = await guest.newPage();
    const path = new URL(url).pathname;
    await answer.goto(path);
    const form = answer.getByRole('form', { name: 'Survey' });
    await expect(form).toBeVisible({ timeout: 60_000 });
    await expect(answer.content()).resolves.not.toMatch(/"weight"|"score"/);
    await form.getByRole('radio', { name: '5', exact: true }).click();
    await form.getByRole('button', { name: 'Send my answers' }).click();
    await expect(answer.getByRole('status')).toContainText('Thank you', { timeout: 30_000 });
    await answer.reload();
    await expect(answer.getByRole('alert')).toContainText('already been answered', { timeout: 30_000 });
    await guest.close();

    await page.getByRole('textbox', { name: /What was said/ }).fill(shop.name);
    await expect(page.getByTestId('response-row').filter({ hasText: `After a visit ${tag}` }).first()).toContainText('100%', { timeout: 30_000 });
    await noInnerHorizontalScroll(page);
  });
});
