import { expect, test } from '@playwright/test';
import { noHorizontalScroll, noNativeSelect, open } from './support/page';
import { pick } from './support/quotes';
import { attemptTag } from './support/vendors';

const letters = (n: number) => Array.from({ length: n }, () => String.fromCharCode(65 + Math.floor(Math.random() * 26))).join('');

test.describe('places', () => {
  test('Setup, Places opens on its list; a country, a county, a city and a town are added, found and switched off', async ({ page }, testInfo) => {
    test.slow();
    const tag = attemptTag(testInfo.project.name, testInfo.retry);
    const code = letters(2);
    const long = `${code}${letters(1)}`;
    const name = `Land ${tag}`;
    await open(page, '/admin/settings/setup', 'Setup');
    await expect(page.getByRole('main').getByRole('link', { name: /^Places/ })).toBeVisible();
    await open(page, '/admin/settings/setup/places', 'Places');
    const main = page.getByRole('main');
    for (const link of ['Countries', 'Counties, states and provinces', 'Cities', 'Towns and areas']) await expect(main.getByRole('link', { name: new RegExp(link) })).toBeVisible();
    await noHorizontalScroll(page);

    await open(page, '/admin/settings/setup/places/countries', 'Countries');
    await noNativeSelect(page);
    await page.getByRole('searchbox').fill('Kenya');
    await expect(page.getByText(/^Kenyan/)).toBeVisible({ timeout: 60_000 });
    await page.getByRole('searchbox').fill('');
    await page.getByRole('button', { name: 'Add a country' }).click();
    const form = page.getByRole('form', { name: 'New country' });
    await form.getByLabel('Name').fill(name);
    await form.getByLabel('Country code').fill(code);
    await form.getByLabel('Long code').fill(long);
    await form.getByLabel('Nationality').fill(`Landish ${tag}`);
    await form.getByLabel('Dialling code').fill('999');
    await form.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(page.getByText(`${name} is saved.`)).toBeVisible({ timeout: 30_000 });
    await page.getByRole('searchbox').fill(name);
    const row = page.getByRole('list', { name: 'Countries' }).getByRole('listitem').filter({ hasText: name });
    await expect(row).toHaveCount(1, { timeout: 30_000 });
    await expect(row).toContainText(`Landish ${tag}`);

    // Changing it shows what was written.
    await row.getByRole('button', { name: 'Change' }).click();
    await expect(page.getByRole('form', { name: `Change ${name}` }).getByLabel('Nationality')).toHaveValue(`Landish ${tag}`, { timeout: 30_000 });
    await page.getByRole('button', { name: 'Cancel' }).click();

    // A county in it, then a city in the county, then a town in the city.
    await open(page, '/admin/settings/setup/places/regions', 'Counties, states and provinces');
    await page.getByRole('button', { name: 'Add one' }).click();
    const region = page.getByRole('form', { name: /^New county/ });
    await pick(page, region.getByRole('combobox', { name: 'Country' }), name, new RegExp(`^${name}`));
    await region.getByLabel('Name', { exact: true }).fill(`Province ${tag}`);
    await region.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(page.getByText(`Province ${tag} is saved.`)).toBeVisible({ timeout: 30_000 });

    await open(page, '/admin/settings/setup/places/cities', 'Cities');
    await page.getByRole('button', { name: 'Add a city' }).click();
    const city = page.getByRole('form', { name: 'New city' });
    await pick(page, city.getByRole('combobox', { name: 'Country' }), name, new RegExp(`^${name}`));
    await pick(page, city.getByRole('combobox', { name: /County, state or province/ }), `Province ${tag}`, new RegExp(`^Province ${tag}`));
    await city.getByLabel('Name', { exact: true }).fill(`City ${tag}`);
    await city.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(page.getByText(`City ${tag} is saved.`)).toBeVisible({ timeout: 30_000 });

    await open(page, '/admin/settings/setup/places/towns', 'Towns and areas');
    await page.getByRole('button', { name: 'Add a town or area' }).click();
    const town = page.getByRole('form', { name: /^New town/ });
    await pick(page, town.getByRole('combobox', { name: 'City' }), `City ${tag}`, new RegExp(`^City ${tag}`));
    await town.getByLabel('Name', { exact: true }).fill(`Area ${tag}`);
    await town.getByLabel('Postal code').fill('00100');
    await town.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(page.getByText(`Area ${tag} is saved.`)).toBeVisible({ timeout: 30_000 });
    await page.getByRole('searchbox').fill(`Area ${tag}`);
    await expect(page.getByRole('list', { name: 'Towns and areas' }).getByRole('listitem')).toContainText(`City ${tag}`, { timeout: 30_000 });

    // Switched off, a country is no longer offered where an address is written.
    await open(page, '/admin/settings/setup/places/countries', 'Countries');
    await page.getByRole('searchbox').fill(name);
    const again = page.getByRole('list', { name: 'Countries' }).getByRole('listitem').filter({ hasText: name });
    await again.getByRole('button', { name: 'Stop using' }).click();
    await expect(page.getByText(`${name} is no longer offered.`)).toBeVisible({ timeout: 30_000 });
    await expect(again).toContainText('Not used');
    await noHorizontalScroll(page);
  });

  test('a vendor added from the order form closes its window, hands the vendor to the order, and takes the country and its currency from the lists', async ({ page }, testInfo) => {
    test.slow();
    const tag = attemptTag(testInfo.project.name, testInfo.retry);
    await open(page, '/admin/vendors/orders/new', /New purchase order|New order/);
    const vendor = page.getByRole('combobox', { name: 'Vendor' });
    await vendor.click();
    await expect(page.getByRole('link', { name: 'Add a vendor' })).toBeVisible({ timeout: 60_000 });
    await page.getByRole('link', { name: 'Add a vendor' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add a vendor' });
    await expect(dialog).toBeVisible({ timeout: 60_000 });
    await noNativeSelect(page);
    await dialog.getByLabel('Legal name').fill(`Places Vendor ${tag}`);
    await dialog.getByLabel('Email').fill(`places.${tag}@example.test`);
    await expect(dialog.getByRole('combobox', { name: 'Country' })).toBeVisible();
    await pick(page, dialog.getByRole('combobox', { name: 'Country' }), 'Kenya', /^Kenya/);
    await expect(dialog.getByRole('combobox', { name: 'Currency' })).toHaveValue('KES', { timeout: 30_000 });
    await dialog.getByRole('button', { name: 'Add vendor' }).click();
    await expect(dialog).toHaveCount(0, { timeout: 60_000 });
    await expect(page).toHaveURL(/\/admin\/vendors\/orders\/new$/);
    await expect(page.getByRole('combobox', { name: 'Vendor' })).toHaveValue(`Places Vendor ${tag}`, { timeout: 30_000 });
    await noHorizontalScroll(page);
  });
});
