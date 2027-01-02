import { expect, test, type Page } from '@playwright/test';
import { saidIn } from './support/messages';
import { inMenu } from './support/row-actions';
import { pick } from './support/quotes';
import { clickUntilVisible, noHorizontalScroll, noNativeSelect, open } from './support/page';

const row = (page: Page, text: string) => page.locator('[data-row]').filter({ hasText: text });
const search = (page: Page, text: string) => page.getByRole('region', { name: 'Find and narrow' }).getByLabel('Search').fill(text);

test.describe('dimensions', () => {
  test('the list is a register: figures, quick views, search and downloads, and new and edit open as windows with their own addresses', async ({ page }, testInfo) => {
    test.slow();
    const code = `E2E${testInfo.project.name === 'phone' ? 'P' : 'D'}${String(Date.now()).slice(-6)}`;
    await open(page, '/admin/settings/dimensions', 'Dimensions');
    await noNativeSelect(page);
    await noHorizontalScroll(page);
    await expect(page.locator('[data-row]').first()).toBeVisible({ timeout: 30_000 });
    const csv = page.getByTestId('dimension-register-download-csv');
    const answer = await page.request.get((await csv.getAttribute('href')) ?? '');
    expect(answer.status()).toBe(200);
    expect(answer.headers()['content-type']).toContain('text/csv');

    await page.getByRole('link', { name: 'New dimension' }).click();
    await expect(page).toHaveURL(/\/admin\/settings\/dimensions\/new$/);
    const dialog = page.getByRole('dialog', { name: 'New dimension' });
    await expect(dialog).toBeVisible({ timeout: 30_000 });
    const form = dialog.getByRole('form', { name: 'New dimension' });
    await form.getByLabel('Code').fill(code);
    await form.getByLabel('Name').fill(`E2E ${code}`);
    // The option comes from the server's list, one page at a time, behind a picker. Each option can belong to one dimension only, so a
    // retry (after a failed first try left one behind) does without.
    const optionName = testInfo.project.name === 'phone' ? 'Site' : 'Warehouse';
    if (testInfo.retry === 0) await pick(page, form.getByRole('combobox', { name: 'Option' }), optionName, optionName);
    // Ticking "default" makes it global and switches off shortcut.
    await form.getByLabel('Default').check();
    await expect(form.getByLabel('Global')).toBeChecked();
    await expect(form.getByLabel('Global')).toBeDisabled();
    await expect(form.getByRole('button', { name: 'Add dimension' })).toBeInViewport();
    // A number is needed for a default dimension: the form says so before anything is sent.
    await form.getByRole('button', { name: 'Add dimension' }).click();
    await expect(form.getByText(/dimension number is needed/i).or(page.getByRole('region', { name: 'Notifications' }).getByText(/dimension number is needed/i)).first()).toBeVisible();
    await form.getByLabel(/Number/).fill(String(100 + (Date.now() % 800)));
    await form.getByRole('button', { name: 'Add dimension' }).click();
    await expect(saidIn(page, `${code} added.`)).toBeVisible({ timeout: 30_000 });

    // A new dimension opens on its values. Back on the list it is found by search, and the same code is refused with words.
    await page.goto('/admin/settings/dimensions/new');
    const again = page.getByRole('form', { name: 'New dimension' });
    await again.getByLabel('Code').fill(code);
    await again.getByLabel('Name').fill('again');
    await again.getByLabel(/Number/).fill('7');
    await again.getByRole('button', { name: 'Add dimension' }).click();
    await expect(saidIn(page, /already exists/)).toBeVisible({ timeout: 30_000 });

    await open(page, '/admin/settings/dimensions', 'Dimensions');
    await search(page, code);
    const mine = row(page, `E2E ${code}`);
    await expect(mine).toBeVisible({ timeout: 30_000 });
    const edit = page.getByRole('form', { name: `Edit ${code}` });
    await clickUntilVisible(mine.getByRole('button', { name: `Edit: ${code}` }), edit);
    await expect(page).toHaveURL(/\/edit$/);
    await edit.getByLabel('Name').fill(`E2E ${code} renamed`);
    await edit.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(saidIn(page, `${code} saved.`)).toBeVisible({ timeout: 30_000 });
    await expect(row(page, `E2E ${code} renamed`)).toBeVisible({ timeout: 30_000 });

    // Switched off from the row, found in its own quick view, and then deleted after asking.
    await inMenu(page, row(page, `E2E ${code} renamed`), 'Switch off');
    await expect(saidIn(page, `${code} is switched off.`)).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Switched off', exact: true }).click();
    await expect(row(page, code)).toBeVisible({ timeout: 30_000 });
    await inMenu(page, row(page, code), 'Delete');
    const ask = page.getByRole('alertdialog');
    await expect(ask).toBeVisible({ timeout: 30_000 });
    await ask.getByRole('button', { name: /cancel|keep/i }).first().click();
    await expect(row(page, code)).toBeVisible();
    await inMenu(page, row(page, code), 'Delete');
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete with its values' }).click();
    await expect(saidIn(page, `${code} deleted.`)).toBeVisible({ timeout: 30_000 });
    await expect(row(page, code)).toHaveCount(0, { timeout: 30_000 });
    await noHorizontalScroll(page);
  });

  test('a dimension gets values: added in a window, given a parent, changed, switched off and deleted after asking', async ({ page }, testInfo) => {
    test.slow();
    const code = `V${testInfo.project.name === 'phone' ? 'P' : 'D'}${String(Date.now()).slice(-6)}`;
    await open(page, '/admin/settings/dimensions/new', 'New dimension');
    const form = page.getByRole('form', { name: 'New dimension' });
    await form.getByLabel('Code').fill(code);
    await form.getByLabel('Name').fill(`Values ${code}`);
    await form.getByRole('button', { name: 'Add dimension' }).click();
    await expect(saidIn(page, `${code} added.`)).toBeVisible({ timeout: 30_000 });

    await open(page, '/admin/settings/dimensions', 'Dimensions');
    await search(page, code);
    await row(page, `Values ${code}`).getByRole('button', { name: `Values: ${code}` }).click();
    await expect(page.getByRole('heading', { name: new RegExp(code), level: 2 })).toBeVisible({ timeout: 30_000 });
    await noNativeSelect(page);

    for (const v of ['A1', 'A2']) {
      await page.getByRole('link', { name: 'New value' }).click();
      await expect(page).toHaveURL(/\/values\/new$/);
      const dialog = page.getByRole('dialog', { name: new RegExp(`New ${code} value`) });
      await expect(dialog).toBeVisible({ timeout: 30_000 });
      const valueForm = dialog.getByRole('form');
      await valueForm.getByLabel('Code').fill(v);
      await valueForm.getByLabel('Name').fill(`Value ${v}`);
      if (v === 'A2') await pick(page, valueForm.getByRole('combobox', { name: 'Under' }), 'A1', /A1/);
      await expect(valueForm.getByRole('button', { name: 'Add value' })).toBeInViewport();
      await valueForm.getByRole('button', { name: 'Add value' }).click();
      await expect(saidIn(page, `${v} added.`)).toBeVisible({ timeout: 30_000 });
    }
    const second = row(page, 'Value A2');
    await expect(second).toContainText('A1', { timeout: 30_000 });

    const edit = page.getByRole('form', { name: 'Edit A2' });
    await clickUntilVisible(second.getByRole('button', { name: 'Edit: A2' }), edit);
    await expect(page).toHaveURL(/\/values\/[0-9a-f-]{36}\/edit$/);
    await edit.getByLabel('Name').fill('Value A2 renamed');
    await edit.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(saidIn(page, 'A2 saved.')).toBeVisible({ timeout: 30_000 });

    const renamed = row(page, 'Value A2 renamed');
    await inMenu(page, renamed, 'Switch off');
    await expect(saidIn(page, 'A2 is switched off.')).toBeVisible({ timeout: 30_000 });
    await expect(renamed).toContainText('Switched off', { timeout: 30_000 });

    // Deleting asks first; cancelling changes nothing, and the second time does it.
    await inMenu(page, renamed, 'Delete');
    await page.getByRole('alertdialog').getByRole('button', { name: /cancel|keep/i }).first().click();
    await expect(renamed).toBeVisible();
    await inMenu(page, renamed, 'Delete');
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete for good' }).click();
    await expect(saidIn(page, 'A2 deleted.')).toBeVisible({ timeout: 30_000 });
    await expect(row(page, 'Value A2 renamed')).toHaveCount(0, { timeout: 30_000 });

    // The values download, and the dimension is removed with its values.
    const csv = page.getByTestId('dimension-value-download-csv');
    const file = await page.request.get((await csv.getAttribute('href')) ?? '');
    expect(file.status()).toBe(200);
    expect(await file.text()).toContain('Value A1');
    await page.getByRole('link', { name: /All dimensions/ }).click();
    await search(page, code);
    await inMenu(page, row(page, `Values ${code}`), 'Delete');
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete with its values' }).click();
    await expect(saidIn(page, `${code} deleted.`)).toBeVisible({ timeout: 30_000 });
    await noHorizontalScroll(page);
  });

  test('a dimension or a value that is not there is not found, on its own address', async ({ page }) => {
    const none = '00000000-0000-4000-8000-000000000000';
    for (const address of [`/admin/settings/dimensions/${none}/edit`, `/admin/settings/dimensions/${none}/values/new`, `/admin/settings/dimensions/${none}/values/${none}/edit`, '/admin/settings/dimensions/not-an-id/edit']) {
      await page.goto(address);
      await expect(page.getByRole('heading', { name: 'Not found', level: 2 })).toBeVisible({ timeout: 60_000 });
    }
  });
});
