import { execFileSync } from 'node:child_process';
import { expect, test } from '@playwright/test';
import { e2eEnvironment } from './support/env';
import { clickUntilVisible, noHorizontalScroll, noInnerHorizontalScroll, noNativeSelect, open } from './support/page';
import { pick } from './support/quotes';
import { attemptTag, invoiceTool } from './support/vendors';

function spareAccount(tag: string): { code: string; name: string } {
  const output = execFileSync('pnpm', ['exec', 'tsx', 'e2e/support/petty-account-fixture.ts', tag], { env: { ...process.env, ...e2eEnvironment() }, encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 });
  const line = output.split('\n').find((l) => l.startsWith('FIXTURE '));
  if (line === undefined) throw new Error(`the account fixture printed nothing usable: ${output.slice(-500)}`);
  return JSON.parse(line.slice('FIXTURE '.length)) as { code: string; name: string };
}

test.describe('petty cash floats', () => {
  test('the register finds, narrows and sorts floats, gives figures for the list, and offers downloads', async ({ page, request }, testInfo) => {
    test.slow();
    const tag = attemptTag(testInfo.project.name, testInfo.retry);
    invoiceTool('prepare');
    invoiceTool('payments-prepare');
    const one = invoiceTool('petty-float', `${tag}a`);
    const two = invoiceTool('petty-float', `${tag}b`);

    await open(page, '/admin/petty-cash', 'Petty cash');
    await noNativeSelect(page);
    await noHorizontalScroll(page);
    await noInnerHorizontalScroll(page);
    const figures = page.getByRole('group', { name: 'Figures for this list' }).or(page.getByLabel('Figures for this list'));
    await expect(figures.getByText('Cash held')).toBeVisible({ timeout: 60_000 });

    // The search narrows the list to the float asked for, and the figures follow it.
    await page.getByRole('searchbox').or(page.getByPlaceholder('Name, code or who looks after it')).first().fill(one.name ?? '');
    const list = page.getByRole('table', { name: 'Floats' }).or(page.getByRole('list', { name: 'Floats' }));
    await expect(list.getByText(one.name ?? '').first()).toBeVisible({ timeout: 60_000 });
    await expect(list.getByText(two.name ?? '')).toHaveCount(0);
    await expect(figures.getByText('10,000.00').first()).toBeVisible({ timeout: 60_000 });

    // A search that matches nothing says so in words, and Clear all brings the list back.
    await page.getByPlaceholder('Name, code or who looks after it').fill(`nothing-${tag}`);
    await expect(page.getByText('No float matches that.')).toBeVisible({ timeout: 60_000 });
    await page.getByPlaceholder('Name, code or who looks after it').fill('');
    await expect(list.getByText(two.name ?? '').first()).toBeVisible({ timeout: 60_000 });

    // Quick views: a float that is in use shows under "In use", and none shows under "Switched off".
    await page.getByRole('button', { name: 'Switched off', exact: true }).click();
    await expect(list.getByText(one.name ?? '')).toHaveCount(0);
    await page.getByRole('button', { name: 'In use', exact: true }).click();
    await expect(list.getByText(one.name ?? '').first()).toBeVisible({ timeout: 60_000 });

    // The downloads are of what is on the screen, and come back as files.
    // The route is compiled on its first use by the development server, which can drop the first request; a person would ask again.
    let body = '';
    await expect(async () => {
      const csv = await request.get(`/api/admin/petty-cash/floats/export?format=csv&query=${encodeURIComponent(one.name ?? '')}`, { timeout: 60_000 });
      expect(csv.status()).toBe(200);
      expect(csv.headers()['content-type']).toContain('text/csv');
      body = await csv.text();
    }).toPass({ timeout: 120_000 });
    expect(body).toContain(one.name ?? '');
    expect(body).not.toContain(two.name ?? '');
    expect((await request.get('/api/admin/petty-cash/floats/export?format=exe')).status()).toBe(400);
  });

  test('a float is written on a page of its own, and the same form opens over the list', async ({ page }, testInfo) => {
    test.slow();
    const tag = attemptTag(testInfo.project.name, testInfo.retry);
    invoiceTool('prepare');
    const spare = spareAccount(tag);

    // From the list, the form opens over it and Escape leaves the list as it was.
    await open(page, '/admin/petty-cash', 'Petty cash');
    await clickUntilVisible(page.getByRole('link', { name: 'New float' }), page.getByRole('dialog', { name: 'New float' }));
    const dialog = page.getByRole('dialog', { name: 'New float' });
    await noNativeSelect(page);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(page).toHaveURL(/\/admin\/petty-cash$/);

    // At its own address it is a page, with the whole form and its save button in view.
    await open(page, '/admin/petty-cash/new', 'New float');
    await noNativeSelect(page);
    await noHorizontalScroll(page);
    const form = page.getByRole('form', { name: 'New float' });
    // A phone may run the form past one screen (rule 19); a wide screen shows the whole form and its save button.
    if (testInfo.project.name === 'desktop') await expect(form.getByRole('button', { name: 'Save the float' })).toBeInViewport();

    // Nothing filled in is refused in words, in the page.
    await form.getByRole('button', { name: 'Save the float' }).dispatchEvent('click');
    await expect(page.getByRole('alert').first()).toBeVisible({ timeout: 60_000 });

    await form.getByLabel('Code').fill(`NF${tag}`.slice(0, 20));
    await form.getByLabel('Name', { exact: true }).fill(`New float ${tag}`);
    await pick(page, form.getByRole('combobox', { name: 'Looked after by' }), 'e2e', /e2e/i);
    await pick(page, form.getByRole('combobox', { name: 'Cash account the float is kept in' }), spare.code, new RegExp(spare.code, 'i'));
    await pick(page, form.getByRole('combobox', { name: 'Ledger account for the cash' }), '1110', /^1110/);
    await form.getByLabel('Topped up to').fill('5000');
    await form.getByLabel('Most one voucher may pay').fill('500');
    await form.getByLabel('Most that may be paid in a day').fill('1000');
    await form.getByLabel('Minimum balance').fill('200');
    await form.getByRole('button', { name: 'Save the float' }).dispatchEvent('click');
    await expect(page).toHaveURL(/\/admin\/petty-cash\/[0-9a-f-]{36}$/, { timeout: 60_000 });
    await expect(page.getByText(`New float ${tag}`).first()).toBeVisible({ timeout: 60_000 });

    // It is in the register.
    await open(page, '/admin/petty-cash', 'Petty cash');
    await page.getByPlaceholder('Name, code or who looks after it').fill(`New float ${tag}`);
    await expect(page.getByText(`New float ${tag}`).first()).toBeVisible({ timeout: 60_000 });
  });

  test('a cash-out starts by choosing the float when none was given, and the register finds it, narrows it and offers it as a file', async ({ page, request }, testInfo) => {
    test.slow();
    const tag = attemptTag(testInfo.project.name, testInfo.retry);
    invoiceTool('prepare');
    invoiceTool('payments-prepare');
    const made = invoiceTool('petty-float', tag);

    // Without a float the page asks for one, and choosing it carries on to the form.
    await open(page, '/admin/petty-cash/vouchers/new', 'New petty cash voucher');
    await noNativeSelect(page);
    await pick(page, page.getByRole('combobox', { name: 'Float' }), made.name ?? '', new RegExp(made.name ?? ''));
    await expect(page.getByLabel('Who is paid')).toBeVisible({ timeout: 60_000 });
    await expect(page).toHaveURL(/vouchers\/new\?float=[0-9a-f-]{36}/);
    await page.getByLabel('Who is paid').fill(`Stationer ${tag}`);
    await page.getByLabel('Amount', { exact: true }).fill('180');
    await page.getByLabel('What it is for').fill('Pens and paper');
    await page.getByLabel('Number on the receipt').fill(`R-${tag}`);
    await pick(page, page.getByRole('combobox', { name: 'Booked to the expense' }), '6200', /^6200/);
    await page.getByRole('button', { name: 'Save as a draft' }).dispatchEvent('click');
    await expect(page.getByRole('heading', { name: /^Petty cash \(not numbered yet\)/, level: 2 })).toBeVisible({ timeout: 60_000 });

    // The register finds it by who was paid, and the views and the status choice narrow it.
    await open(page, '/admin/petty-cash/vouchers', 'Cash-outs');
    await noHorizontalScroll(page);
    await noInnerHorizontalScroll(page);
    const search = page.getByPlaceholder('Voucher, who was paid, what for or receipt number');
    await search.fill(`Stationer ${tag}`);
    const list = page.getByRole('table', { name: 'Petty cash vouchers' }).or(page.getByRole('list', { name: 'Petty cash vouchers' }));
    await expect(list.getByText(`Stationer ${tag}`).first()).toBeVisible({ timeout: 60_000 });
    await expect(list.getByText('Draft').first()).toBeVisible();
    await page.getByRole('button', { name: 'To approve', exact: true }).click();
    await expect(list.getByText(`Stationer ${tag}`)).toHaveCount(0, { timeout: 60_000 });
    await page.getByRole('button', { name: 'All', exact: true }).click();
    await expect(list.getByText(`Stationer ${tag}`).first()).toBeVisible({ timeout: 60_000 });
    await search.fill(`nothing-${tag}`);
    await expect(page.getByText('No cash-out matches that.')).toBeVisible({ timeout: 60_000 });
    await search.fill(`Stationer ${tag}`);
    await expect(list.getByText(`Stationer ${tag}`).first()).toBeVisible({ timeout: 60_000 });

    // The file holds what is on the screen.
    let body = '';
    await expect(async () => {
      const csv = await request.get(`/api/admin/petty-cash/vouchers/export?format=csv&query=${encodeURIComponent(`Stationer ${tag}`)}`, { timeout: 60_000 });
      expect(csv.status()).toBe(200);
      expect(csv.headers()['content-type']).toContain('text/csv');
      body = await csv.text();
    }).toPass({ timeout: 120_000 });
    expect(body).toContain(`Stationer ${tag}`);
    expect((await request.get('/api/admin/petty-cash/vouchers/export?format=exe')).status()).toBe(400);
  });
});
