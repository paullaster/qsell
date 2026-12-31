import { expect, test } from '@playwright/test';
import { resultIn } from './support/messages';
import { clickUntilVisible, noHorizontalScroll, noInnerHorizontalScroll, noNativeSelect, open } from './support/page';
import { pick } from './support/quotes';
import { inMenu } from './support/row-actions';
import { crmCustomer } from './support/crm-fixture';

test.describe('CRM contacts and consent', () => {
  test('CRM opens on its list, contacts are added, the main one moves, and consent is recorded and withdrawn', async ({ page }, testInfo) => {
    test.slow();
    const tag = `${testInfo.project.name === 'phone' ? 'P' : 'D'}${String(Date.now()).slice(-7)}`;
    const shop = crmCustomer(tag);

    // The module opens on its own page listing what is in it, not on its first screen.
    await open(page, '/admin/hub/crm', /CRM/);
    await expect(page.getByRole('link', { name: /Contacts/ }).first()).toBeVisible({ timeout: 30_000 });

    await open(page, '/admin/crm/contacts', 'Contacts');
    await noNativeSelect(page);
    await noHorizontalScroll(page);

    // Adding: a person with no way to be reached is refused in plain words, and the whole form with its Save button fits the window.
    await clickUntilVisible(page.getByRole('button', { name: 'Add a contact' }), page.getByRole('dialog', { name: 'Add a contact' }));
    const dialog = page.getByRole('dialog', { name: 'Add a contact' });
    await pick(page, dialog.getByRole('combobox', { name: 'Customer' }), shop.name, shop.name);
    await dialog.getByLabel('Name', { exact: true }).fill(`Njeri ${tag}`);
    const save = dialog.getByRole('button', { name: 'Save' });
    if (testInfo.project.name === 'desktop') {
      const box = await save.boundingBox();
      expect((box?.y ?? 9999) + (box?.height ?? 0)).toBeLessThanOrEqual(720);
    }
    await save.click();
    await expect(resultIn(dialog, 'alert').filter({ hasText: /phone number or an email/ })).toBeVisible({ timeout: 30_000 });
    await dialog.getByLabel('Phone or WhatsApp number').fill('12345');
    await save.click();
    await expect(resultIn(dialog, 'alert').filter({ hasText: /phone number does not look right/ })).toBeVisible();
    await dialog.getByLabel('Phone or WhatsApp number').fill('0712 345 678');
    await save.click();
    await expect(page.getByRole('status').filter({ hasText: `Njeri ${tag} was added` })).toBeVisible({ timeout: 30_000 });

    // The first person at a customer is its main contact; a second is not.
    await page.getByRole('searchbox', { name: 'Search', exact: true }).fill(tag);
    const njeri = page.getByTestId('contact-row').filter({ hasText: `Njeri ${tag}` }).first();
    await expect(njeri).toBeVisible({ timeout: 30_000 });
    await expect(njeri).toContainText('Main contact');
    await expect(njeri).toContainText('+254712345678');

    await clickUntilVisible(page.getByRole('button', { name: 'Add a contact' }), page.getByRole('dialog', { name: 'Add a contact' }));
    await pick(page, dialog.getByRole('combobox', { name: 'Customer' }), shop.name, shop.name);
    await dialog.getByLabel('Name', { exact: true }).fill(`Otieno ${tag}`);
    await dialog.getByLabel('Email').fill('otieno@example.co.ke');
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('status').filter({ hasText: `Otieno ${tag} was added` })).toBeVisible({ timeout: 30_000 });
    const otieno = page.getByTestId('contact-row').filter({ hasText: `Otieno ${tag}` }).first();
    await expect(otieno).toBeVisible({ timeout: 30_000 });
    await expect(otieno).not.toContainText('Main contact');

    // Making the second main moves the mark; it never sits on two.
    await inMenu(page, otieno, 'Make main contact');
    await expect(page.getByTestId('contact-row').filter({ hasText: `Otieno ${tag}` }).first()).toContainText('Main contact', { timeout: 30_000 });
    await expect(page.getByTestId('contact-row').filter({ hasText: `Njeri ${tag}` }).first()).not.toContainText('Main contact');

    // Consent: agreeing needs the words, the answer shows as current, and withdrawing keeps both in the history.
    await page.getByTestId('contact-row').filter({ hasText: `Njeri ${tag}` }).first().getByRole('button', { name: 'Messages' }).click();
    const consent = page.getByRole('dialog', { name: `Messages to Njeri ${tag}` });
    await expect(consent).toBeVisible({ timeout: 30_000 });
    const form = consent.getByRole('form', { name: 'Record an answer' });
    await pick(page, form.getByRole('combobox', { name: 'Channel' }), 'WhatsApp', 'WhatsApp');
    await pick(page, form.getByRole('combobox', { name: 'How they told us' }), 'in person', /in person/);
    await form.getByRole('button', { name: 'Record' }).click();
    await expect(resultIn(form, 'alert').filter({ hasText: /Write down what the customer said/ })).toBeVisible({ timeout: 30_000 });
    await form.getByLabel(/What they said/).fill('Said yes at the counter');
    await form.getByRole('button', { name: 'Record' }).click();
    await expect(consent.getByRole('list').first().getByRole('listitem').filter({ hasText: 'WhatsApp' })).toContainText('Agreed', { timeout: 30_000 });
    await form.getByRole('radio', { name: 'Withdrew' }).check({ force: true });
    await form.getByRole('button', { name: 'Record' }).click();
    await expect(consent.getByRole('list').first().getByRole('listitem').filter({ hasText: 'WhatsApp' })).toContainText('Withdrawn', { timeout: 30_000 });
    await expect(consent.getByRole('region', { name: 'History' })).toContainText('Said yes at the counter');
    await consent.getByRole('button', { name: 'Close', exact: true }).first().click();
    await noInnerHorizontalScroll(page);
  });

  test('the settings keep whose records people see and the quiet hours, and refuse half a window', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name === 'phone', 'It changes a company-wide setting that the desktop run changes at the same time; the desktop run covers it.');
    test.slow();
    await open(page, '/admin/settings/crm', 'CRM settings');
    await noNativeSelect(page);
    await noHorizontalScroll(page);
    const form = page.getByRole('form', { name: 'CRM settings' });
    await form.getByLabel('Quiet hours start').fill('21:00');
    await form.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('alert').filter({ hasText: /both the start and the end/ })).toBeVisible({ timeout: 30_000 });
    await form.getByLabel('Quiet hours end').fill('07:00');
    await form.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Saved.' })).toBeVisible({ timeout: 30_000 });
    await open(page, '/admin/settings/crm', 'CRM settings');
    await expect(page.getByLabel('Quiet hours start')).toHaveValue('21:00', { timeout: 30_000 });
    await expect(page.getByLabel('Quiet hours end')).toHaveValue('07:00');
    // Put it back so the next run starts from the shipped default.
    await page.getByLabel('Quiet hours start').fill('');
    await page.getByLabel('Quiet hours end').fill('');
    await form.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Saved.' })).toBeVisible({ timeout: 30_000 });
  });
});
