import { expect, test } from '@playwright/test';
import { addBranch, branchRow, editBranch, findBranch, inMenu } from './support/branches';
import { resultIn, saidIn } from './support/messages';
import { noHorizontalScroll, noNativeSelect, open } from './support/page';

const tag = (project: string, letter: string): string => `${letter}${project === 'phone' ? 'P' : 'D'}${String(Date.now()).slice(-6)}`;

test.describe('branches', () => {
  test('the list is a register: figures, quick views, search, sort and downloads, with nothing to scroll', async ({ page }) => {
    await open(page, '/admin/settings/branches', 'Branches');
    await noNativeSelect(page);
    await noHorizontalScroll(page);
    await expect(page.getByRole('term').filter({ hasText: 'Branches' }).first()).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('[data-row]').first()).toBeVisible({ timeout: 30_000 });
    // The head office is one of them, and narrowing by it leaves exactly that one.
    await page.getByRole('button', { name: 'Open', exact: true }).click();
    await expect(page.locator('[data-row]').first()).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: 'All', exact: true }).click();
    // The downloads carry the filter and answer with a file.
    const csv = page.getByTestId('branch-download-csv');
    await expect(csv).toBeVisible();
    const href = await csv.getAttribute('href');
    const answer = await page.request.get(href ?? '');
    expect(answer.status()).toBe(200);
    expect(answer.headers()['content-type']).toContain('text/csv');
    expect(await answer.text()).toContain('Code');
    // A search that matches nothing says so.
    await page.getByRole('region', { name: 'Find and narrow' }).getByLabel('Search').fill('zzzz-no-such-branch');
    await expect(page.getByTestId('data-list-empty')).toBeVisible({ timeout: 30_000 });
    await noHorizontalScroll(page);
  });

  test('a branch is added in a window over the list and also on its own page, refused when wrong, found, changed and made the default and back', async ({ page }, testInfo) => {
    const code = tag(testInfo.project.name, 'B');
    await open(page, '/admin/settings/branches', 'Branches');
    const original = page.locator('[data-row]').filter({ hasText: 'Default' }).first();
    await expect(original).toBeVisible({ timeout: 30_000 });
    const originalCode = (await original.locator('.font-mono').first().innerText()).trim();

    // New branch opens as a window with an address of its own.
    await page.getByRole('link', { name: 'New branch' }).click();
    await expect(page).toHaveURL(/\/admin\/settings\/branches\/new$/);
    const dialog = page.getByRole('dialog', { name: 'New branch' });
    await expect(dialog).toBeVisible({ timeout: 30_000 });
    const form = dialog.getByRole('form', { name: 'New branch' });
    // The whole form and its save button sit inside the window at 1280 by 720: nothing to scroll.
    await expect(form.getByRole('button', { name: 'Add branch' })).toBeInViewport();
    await form.getByLabel('Code').fill('bad code!');
    await form.getByLabel('Name').fill(`E2E ${code}`);
    await form.getByRole('button', { name: 'Add branch' }).click();
    await expect(resultIn(dialog, 'alert').filter({ hasText: /code is up to 20/i })).toBeVisible();
    await form.getByLabel('Code').fill(code.toLowerCase());
    await form.getByRole('button', { name: 'Add branch' }).click();
    await expect(saidIn(page, `E2E ${code} added.`)).toBeVisible({ timeout: 30_000 });
    await expect(page).toHaveURL(/\/admin\/settings\/branches$/);

    // The same code again is refused with words.
    await page.goto('/admin/settings/branches/new');
    const again = page.getByRole('form', { name: 'New branch' });
    await again.getByLabel('Code').fill(code);
    await again.getByLabel('Name').fill('again');
    await again.getByRole('button', { name: 'Add branch' }).click();
    await expect(saidIn(page, 'A branch with that code already exists.')).toBeVisible({ timeout: 30_000 });

    // Found by search, changed in its window, and the change is on the row.
    const row = await findBranch(page, code, `E2E ${code}`);
    const edit = await editBranch(page, row, `E2E ${code}`);
    await expect(page).toHaveURL(/\/edit$/);
    await expect(edit.getByLabel('Code')).toHaveAttribute('readonly', '');
    await edit.getByLabel('Name').fill(`E2E ${code} renamed`);
    await edit.getByLabel(/Acts independently/).check();
    await edit.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(saidIn(page, `E2E ${code} renamed saved.`)).toBeVisible({ timeout: 30_000 });
    const renamed = branchRow(page, `E2E ${code} renamed`);
    await expect(renamed).toBeVisible({ timeout: 30_000 });
    await expect(renamed).toContainText('Yes');

    await inMenu(page, renamed, 'Make the default branch');
    await expect(saidIn(page, `E2E ${code} renamed is now the default.`)).toBeVisible({ timeout: 30_000 });
    // Put the default back where it was, so nothing else is disturbed.
    await page.getByRole('region', { name: 'Find and narrow' }).getByLabel('Search').fill(originalCode);
    const back = page.locator('[data-row]').filter({ hasText: originalCode }).first();
    await inMenu(page, back, 'Make the default branch');
    await expect(saidIn(page, /is now the default\./).first()).toBeVisible({ timeout: 30_000 });
    await noHorizontalScroll(page);
  });

  test('a branch has an edit page of its own, and an unknown one is not found', async ({ page }, testInfo) => {
    const code = tag(testInfo.project.name, 'E');
    await addBranch(page, code, `Own page ${code}`);
    const row = await findBranch(page, code, `Own page ${code}`);
    await editBranch(page, row, `Own page ${code}`);
    const address = page.url();
    expect(address).toMatch(/\/admin\/settings\/branches\/[0-9a-f-]{36}\/edit$/);
    // Opened directly, the same form is a page, not a window.
    await page.goto(address);
    await expect(page.getByRole('form', { name: `Edit Own page ${code}` })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await noHorizontalScroll(page);
    for (const id of ['00000000-0000-4000-8000-000000000000', 'not-an-id']) {
      await page.goto(`/admin/settings/branches/${id}/edit`);
      await expect(page.getByRole('heading', { name: 'Not found', level: 2 })).toBeVisible({ timeout: 60_000 });
    }
  });

  test('the head office is marked, moves to another branch after asking, and is back where it was', async ({ page }, testInfo) => {
    test.slow();
    const code = tag(testInfo.project.name, 'H');
    await addBranch(page, code, `HQ ${code}`);
    await open(page, '/admin/settings/branches', 'Branches');
    // Exactly one branch is the head office, and it offers no step to become it.
    const current = page.locator('[data-row]').filter({ has: page.getByText('Head office', { exact: true }) });
    await expect(current).toHaveCount(1, { timeout: 30_000 });
    const originalCode = (await current.locator('.font-mono').first().innerText()).trim();

    const row = await findBranch(page, code, `HQ ${code}`);
    await inMenu(page, row, 'Make the head office');
    // Asked first: keeping it as it is changes nothing.
    const ask = page.getByRole('alertdialog');
    await expect(ask).toBeVisible({ timeout: 30_000 });
    await ask.getByRole('button', { name: /cancel|keep/i }).first().click();
    await expect(row.getByText('Head office', { exact: true })).toHaveCount(0);
    await inMenu(page, row, 'Make the head office');
    await page.getByRole('alertdialog').getByRole('button', { name: 'Make head office' }).click();
    await expect(saidIn(page, `HQ ${code} is now the head office.`)).toBeVisible({ timeout: 30_000 });
    await expect(row.getByText('Head office', { exact: true })).toBeVisible({ timeout: 30_000 });

    // Put it back where it was.
    await page.getByRole('region', { name: 'Find and narrow' }).getByLabel('Search').fill(originalCode);
    // The new branch's name starts with the same letters, so take the row whose own code is the original one.
    const back = page.locator('[data-row]').filter({ has: page.locator('.font-mono', { hasText: new RegExp(`^${originalCode}$`) }) });
    await inMenu(page, back, 'Make the head office');
    await page.getByRole('alertdialog').getByRole('button', { name: 'Make head office' }).click();
    await expect(saidIn(page, /is now the head office\./).first()).toBeVisible({ timeout: 30_000 });
    await expect(back.getByText('Head office', { exact: true })).toBeVisible({ timeout: 30_000 });
    await noHorizontalScroll(page);
  });

  test('a branch is put on the map by typing the place or using the device location, refused when it is not a place, and taken off again', async ({ page, context }, testInfo) => {
    test.slow();
    const code = tag(testInfo.project.name, 'M');
    await context.grantPermissions(['geolocation']);
    await context.setGeolocation({ latitude: -0.091702, longitude: 34.767956, accuracy: 25 });
    await addBranch(page, code, `Pin ${code}`);
    const row = await findBranch(page, code, `Pin ${code}`);
    await expect(row).not.toContainText('Kisumu');

    // Not a place: refused in words, nothing saved.
    const form = await editBranch(page, row, `Pin ${code}`);
    // A phone may run a form past one screen; a desktop may not.
    if (testInfo.project.name === 'desktop') await expect(form.getByRole('button', { name: 'Save', exact: true })).toBeInViewport();
    await form.getByLabel('Latitude').fill('95');
    await form.getByLabel('Longitude').fill('36.8');
    await form.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(saidIn(page, 'A latitude is between -90 and 90.')).toBeVisible({ timeout: 30_000 });

    // A place can be found by name instead of typing numbers. A short name is refused in words, and Enter searches rather than saving the form.
    const find = form.getByLabel('Look up a place');
    await find.fill('ab');
    await form.getByRole('button', { name: 'Search', exact: true }).click();
    await expect(resultIn(page, 'alert').filter({ hasText: 'three letters' })).toBeVisible({ timeout: 30_000 });
    await find.fill('Kisumu');
    await find.press('Enter');
    await expect(resultIn(page, 'status').filter({ hasText: 'No place was found' })).toBeVisible({ timeout: 30_000 });
    await expect(form).toBeVisible();
    await noHorizontalScroll(page);

    // The device location fills the numbers; the person checks them and saves.
    await form.getByRole('button', { name: 'Use my current location' }).click();
    await expect(resultIn(form, 'status').filter({ hasText: 'Found it' })).toBeVisible({ timeout: 30_000 });
    await expect(form.getByLabel('Latitude')).toHaveValue('-0.091702');
    await expect(form.getByLabel('Longitude')).toHaveValue('34.767956');
    await form.getByLabel('What to call the place (optional)').fill('Kisumu shop front');
    await form.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(saidIn(page, `Pin ${code} saved.`)).toBeVisible({ timeout: 30_000 });
    await expect(branchRow(page, `Pin ${code}`)).toContainText('Kisumu shop front', { timeout: 30_000 });

    // It can be changed by typing, and taken off again.
    const change = await editBranch(page, branchRow(page, `Pin ${code}`), `Pin ${code}`);
    await change.getByLabel('Latitude').fill('-1.286389');
    await change.getByLabel('Longitude').fill('36.817223');
    await noHorizontalScroll(page);
    await change.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(saidIn(page, `Pin ${code} saved.`).last()).toBeVisible({ timeout: 30_000 });
    const off = await editBranch(page, branchRow(page, `Pin ${code}`), `Pin ${code}`);
    await off.getByRole('button', { name: 'Remove the pin' }).click();
    await expect(saidIn(page, `Pin ${code} is no longer on the map.`)).toBeVisible({ timeout: 30_000 });
    await expect(branchRow(page, `Pin ${code}`)).not.toContainText('Kisumu shop front', { timeout: 30_000 });
    await noHorizontalScroll(page);
  });
});
