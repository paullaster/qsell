import { expect, test } from '@playwright/test';
import { resultIn, saidIn } from './support/messages';
import { openNewQuote, openQuoteOf, pick, saveQuote } from './support/quotes';
import {
  clickUntilVisible,
  noHorizontalScroll,
  noInnerHorizontalScroll,
  noNativeSelect,
  open,
} from './support/page';

const suffix = (project: string) =>
  `${project === 'phone' ? 'P' : 'D'}${String(Date.now()).slice(-6)}`;

test.describe('units of measure', () => {
  test('are made with pickers, converted through a base, protected while used, and deleted after asking', async ({
    page,
  }, testInfo) => {
    const tag = suffix(testInfo.project.name);
    const base = `E2EB${tag}`;
    const multiple = `E2EM${tag}`;
    await open(page, '/admin/settings/units', 'Units of measure');
    await noNativeSelect(page);
    await noHorizontalScroll(page);
    await noInnerHorizontalScroll(page);

    // The standard units are there, and the default one is protected because products use it.
    await page.getByLabel('Search units').fill('Piece');
    const piece = page.getByRole('listitem').filter({ hasText: 'PCS · Piece' });
    await expect(piece).toBeVisible({ timeout: 30_000 });
    await expect(piece.getByText('Default', { exact: true })).toBeVisible();
    await expect(saidIn(piece, /Used by \d+ products?/)).toBeVisible();
    await expect(piece.getByRole('button', { name: 'Delete unit PCS' })).toHaveCount(0);

    // A base unit: made with the kind picker.
    await page.getByRole('button', { name: 'New unit' }).click();
    const form = page.getByRole('form', { name: 'New unit of measure' });
    await form.getByLabel('Code', { exact: true }).fill(base);
    await form.getByLabel('Name', { exact: true }).fill(`E2E base ${tag}`);
    await form.getByLabel('Decimals').fill('3');
    await pick(page, form.getByRole('combobox', { name: 'Kind' }), 'Mass', /Mass/);
    await form.getByRole('button', { name: 'Create unit' }).click();
    await expect(page.getByText(`${base} created.`)).toBeVisible({ timeout: 30_000 });

    // The same code again is refused in words.
    await page.getByRole('button', { name: 'New unit' }).click();
    await form.getByLabel('Code', { exact: true }).fill(base);
    await form.getByLabel('Name', { exact: true }).fill(`E2E again ${tag}`);
    await pick(page, form.getByRole('combobox', { name: 'Kind' }), 'Mass', /Mass/);
    await form.getByRole('button', { name: 'Create unit' }).click();
    await expect(resultIn(form, 'alert').filter({ hasText: /already exists/ })).toBeVisible({ timeout: 30_000 });

    // A multiple of it: the base is picked from the server's list; a zero factor is refused before sending.
    await form.getByLabel('Code', { exact: true }).fill(multiple);
    await form.getByLabel('Name', { exact: true }).fill(`E2E multiple ${tag}`);
    await form.getByLabel('Decimals').fill('0');
    await pick(
      page,
      form.getByRole('combobox', { name: /Is a multiple of/ }),
      base,
      new RegExp(base),
    );
    await form.getByLabel(new RegExp(`How many ${base} make 1`)).fill('0');
    await form.getByRole('button', { name: 'Create unit' }).click();
    await expect(resultIn(form, 'alert').filter({ hasText: /more than zero/ })).toBeVisible();
    await form.getByLabel(new RegExp(`How many ${base} make 1`)).fill('0.001');
    await form.getByRole('button', { name: 'Create unit' }).click();
    await expect(page.getByText(`${multiple} created.`)).toBeVisible({ timeout: 30_000 });

    await page.getByLabel('Search units').fill(tag);
    const multipleRow = page.getByRole('listitem').filter({ hasText: `E2E multiple ${tag}` });
    const baseRow = page.getByRole('listitem').filter({ hasText: `E2E base ${tag}` });
    await expect(multipleRow.getByText(`1 ${multiple} = 0.001 ${base}`)).toBeVisible({
      timeout: 30_000,
    });

    // The base is used by the multiple, so it cannot be deleted; it can still be switched off.
    await expect(saidIn(baseRow, /Used by 1 other unit/)).toBeVisible();
    await expect(baseRow.getByRole('button', { name: `Delete unit ${base}` })).toHaveCount(0);
    await baseRow.getByRole('button', { name: `Switch off ${base}` }).click();
    await expect(page.getByText(`${base} is switched off.`)).toBeVisible({ timeout: 30_000 });
    await expect(baseRow.getByText('Switched off')).toBeVisible();
    await baseRow.getByRole('button', { name: `Switch on ${base}` }).click();
    await expect(page.getByText(`${base} is switched on.`)).toBeVisible({ timeout: 30_000 });

    // A unit in use keeps its meaning: the factor is locked.
    await baseRow.getByRole('button', { name: `Edit ${base}` }).click();
    await expect(page.getByRole('note')).toContainText(/locked/);
    await page.getByRole('button', { name: 'Cancel' }).click();

    // The multiple is unused: deleting asks first, in place, and "Keep it" changes nothing.
    await multipleRow.getByRole('button', { name: `Delete unit ${multiple}` }).click();
    await multipleRow.getByRole('button', { name: 'Keep it' }).click();
    await expect(
      multipleRow.getByRole('button', { name: `Delete unit ${multiple}` }),
    ).toBeVisible();
    await clickUntilVisible(
      multipleRow.getByRole('button', { name: `Delete unit ${multiple}` }),
      multipleRow.getByRole('button', { name: `Confirm: Delete unit ${multiple}` }),
    );
    await multipleRow.getByRole('button', { name: `Confirm: Delete unit ${multiple}` }).click();
    await expect(page.getByText(`${multiple} deleted.`)).toBeVisible({ timeout: 30_000 });

    // Now the base is free to go too.
    await expect(baseRow.getByRole('button', { name: `Delete unit ${base}` })).toBeVisible({
      timeout: 30_000,
    });
    await clickUntilVisible(
      baseRow.getByRole('button', { name: `Delete unit ${base}` }),
      baseRow.getByRole('button', { name: `Confirm: Delete unit ${base}` }),
    );
    await baseRow.getByRole('button', { name: `Confirm: Delete unit ${base}` }).click();
    await expect(page.getByText(`${base} deleted.`)).toBeVisible({ timeout: 30_000 });
    await noHorizontalScroll(page);
  });

  test('a product is counted in a unit and keeps alternate units beside it', async ({
    page,
  }, testInfo) => {
    const tag = suffix(testInfo.project.name);
    const crate = `E2ECR${tag}`;
    // Each project edits its own product: the two share one database, and what is saved stays saved.
    const productName = testInfo.project.name === 'phone' ? 'Sugar 1kg' : 'Salt 500g';
    await open(page, '/admin/settings/units', 'Units of measure');
    await page.getByRole('button', { name: 'New unit' }).click();
    const form = page.getByRole('form', { name: 'New unit of measure' });
    await form.getByLabel('Code', { exact: true }).fill(crate);
    await form.getByLabel('Name', { exact: true }).fill(`E2E crate ${tag}`);
    await pick(page, form.getByRole('combobox', { name: 'Kind' }), 'Packaging', /Packaging/);
    await expect(saidIn(form, /set on the product/)).toBeVisible();
    await form.getByRole('button', { name: 'Create unit' }).click();
    await expect(page.getByText(`${crate} created.`)).toBeVisible({ timeout: 30_000 });

    await open(page, '/admin/products', /Products|Catalog/);
    await page.getByText(productName, { exact: true }).first().click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible({ timeout: 30_000 });
    await dialog.getByRole('button', { name: 'Stock', exact: true }).click();

    // The product is counted in the default unit, picked from the shared list.
    const unit = dialog.getByRole('combobox', { name: /Unit of measure/ });
    await expect(unit).toHaveValue(/PCS/, { timeout: 30_000 });
    await expect(dialog.getByText(/Shipping Weight per PCS/)).toBeVisible();
    await expect(dialog.getByText(/Space it takes per PCS \(litres\)/)).toBeVisible();

    // An alternate unit: 1 crate = 12 pieces.
    // The product may already keep units of its own, so the row just added is the last one, not the first.
    await expect(dialog.getByRole('button', { name: 'Add a unit' })).toBeEnabled({ timeout: 30_000 });
    const before = await dialog.getByRole('group', { name: /^Alternate unit \d+$/ }).count();
    await dialog.getByRole('button', { name: 'Add a unit' }).click();
    await expect(dialog.getByRole('group', { name: /^Alternate unit \d+$/ })).toHaveCount(before + 1);
    const row = dialog.getByRole('group', { name: /^Alternate unit \d+$/ }).last();
    await pick(page, row.getByRole('combobox', { name: 'Unit' }), crate, new RegExp(crate));
    await row.getByLabel(/= how many PCS/).fill('12');
    await dialog.getByRole('button', { name: 'Save Changes' }).click();
    await expect(dialog).toBeHidden({ timeout: 30_000 });

    // It is there when the product is opened again.
    await page.getByText(productName, { exact: true }).first().click();
    await page.getByRole('dialog').getByRole('button', { name: 'Stock', exact: true }).click();
    const again = page.getByRole('dialog').getByRole('group', { name: /^Alternate unit \d+$/ });
    await expect(again).toHaveCount(before + 1, { timeout: 30_000 });
    await expect(again.getByLabel(new RegExp(`1 ${crate} = how many PCS`))).toHaveValue('12');

    // The unit is now used by a product, so it cannot be deleted.
    await page.keyboard.press('Escape');
    await open(page, '/admin/settings/units', 'Units of measure');
    await page.getByLabel('Search units').fill(crate);
    const crateRow = page.getByRole('listitem').filter({ hasText: `E2E crate ${tag}` });
    await expect(crateRow.getByText(/Used by 1 product packaging/)).toBeVisible({
      timeout: 30_000,
    });
    await expect(crateRow.getByRole('button', { name: `Delete unit ${crate}` })).toHaveCount(0);
  });
});

test.describe('fish sold by the kilogram', () => {
  test('stock is counted in decimals, and a quote line can be typed in crates', async ({
    page,
  }, testInfo) => {
    // Units, a product, a quote and a repair of that quote in one run: three times the usual time on a slow machine.
    test.slow();
    const tag = suffix(testInfo.project.name);
    // A retry follows an attempt that may have got far, and what that attempt saved stays saved. Its own unit and customer keep the
    // retry from meeting the earlier attempt's, and the fish is cleared of any unit left on it below.
    const attempt = testInfo.retry === 0 ? tag : `${tag}R${String(testInfo.retry)}`;
    const crate = `E2EFC${attempt}`;
    const buyer = `Crate buyer ${attempt}`;
    const fish = testInfo.project.name === 'phone' ? 'Fish kg Phone' : 'Fish kg Desktop';

    // A crate that holds 20 kg.
    await open(page, '/admin/settings/units', 'Units of measure');
    await page.getByRole('button', { name: 'New unit' }).click();
    const form = page.getByRole('form', { name: 'New unit of measure' });
    await form.getByLabel('Code', { exact: true }).fill(crate);
    await form.getByLabel('Name', { exact: true }).fill(`E2E fish crate ${attempt}`);
    await pick(page, form.getByRole('combobox', { name: 'Kind' }), 'Packaging', /Packaging/);
    await form.getByRole('button', { name: 'Create unit' }).click();
    await expect(page.getByText(`${crate} created.`)).toBeVisible({ timeout: 30_000 });

    // The fish is counted in kg, so its stock takes decimals; a product counted in pieces takes whole numbers only.
    await open(page, '/admin/products', /Products|Catalog/);
    let dialog = page.getByRole('dialog');
    await clickUntilVisible(page.getByText('Rice 5kg', { exact: true }).first(), dialog);
    await dialog.getByRole('button', { name: 'Stock', exact: true }).click();
    const stockField = (d: typeof dialog) =>
      d
        .locator('label', { hasText: /^On-Hand Stock/ })
        .locator('xpath=..')
        .locator('input');
    await expect(stockField(dialog)).toHaveAttribute('step', '1', { timeout: 30_000 });
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toBeHidden({ timeout: 30_000 });

    dialog = page.getByRole('dialog');
    await clickUntilVisible(page.getByText(fish, { exact: true }).first(), dialog);
    await expect(dialog).toBeVisible({ timeout: 30_000 });
    await dialog.getByRole('button', { name: 'Stock', exact: true }).click();
    await expect(dialog.getByRole('combobox', { name: /Unit of measure/ })).toHaveValue(/KG/, {
      timeout: 30_000,
    });
    await expect(dialog.getByText(/Shipping Weight per KG/)).toBeVisible();
    await expect(stockField(dialog)).toHaveAttribute('step', '0.001');
    // The product's saved units arrive after the form opens, and "Add a unit" stays disabled until they have.
    await expect(dialog.getByRole('button', { name: 'Add a unit' })).toBeEnabled({ timeout: 30_000 });
    const left = dialog.getByRole('button', { name: 'Remove alternate unit 1' });
    while (await left.isVisible()) await left.click();
    await stockField(dialog).fill('12.5');
    await dialog.getByRole('button', { name: 'Add a unit' }).click();
    const row = dialog.getByRole('group', { name: 'Alternate unit 1' });
    await pick(page, row.getByRole('combobox', { name: 'Unit' }), crate, new RegExp(crate));
    await row.getByLabel(/= how many KG/).fill('20');
    await dialog.getByRole('button', { name: 'Save Changes' }).click();
    await expect(dialog).toBeHidden({ timeout: 30_000 });

    dialog = page.getByRole('dialog');
    await clickUntilVisible(page.getByText(fish, { exact: true }).first(), dialog);
    await dialog.getByRole('button', { name: 'Stock', exact: true }).click();
    await expect(stockField(dialog)).toHaveValue('12.5', { timeout: 30_000 });
    await dialog.getByRole('button', { name: 'Cancel' }).click();

    // A quote line is typed in crates: the price is for one crate, the quantity is crates.
    const quote = await openNewQuote(page);
    const search = quote.getByRole('combobox', { name: /Quick add/ });
    await search.fill(fish);
    await quote
      .getByRole('option', { name: new RegExp(fish) })
      .first()
      .click();
    await quote.getByRole('button', { name: 'Add', exact: true }).click();
    const unit = quote.getByRole('combobox', { name: `Unit of ${fish}` });
    await expect(unit).toHaveValue(/KG/, { timeout: 30_000 });
    await pick(page, unit, crate, new RegExp(crate));
    await expect(quote.getByLabel(`Unit price of ${fish}`)).toHaveValue('6000', {
      timeout: 30_000,
    });
    await quote.getByRole('spinbutton', { name: `Quantity of ${fish}` }).fill('2');
    await saveQuote(page, quote, buyer);

    const again = await openQuoteOf(page, buyer);
    await expect(again.getByRole('combobox', { name: `Unit of ${fish}` })).toHaveValue(
      new RegExp(crate),
      { timeout: 30_000 },
    );
    await expect(again.getByRole('spinbutton', { name: `Quantity of ${fish}` })).toHaveValue('2');
    await expect(again.getByLabel(`Unit price of ${fish}`)).toHaveValue('6000');
    await again.getByRole('button', { name: 'Cancel' }).click();
    await expect(again).toBeHidden({ timeout: 30_000 });

    // The product stops being sold in crates. The saved quote opens in kilograms at the same total, and says so.
    await open(page, '/admin/products', /Products|Catalog/);
    dialog = page.getByRole('dialog');
    await clickUntilVisible(page.getByText(fish, { exact: true }).first(), dialog);
    await dialog.getByRole('button', { name: 'Stock', exact: true }).click();
    await dialog.getByRole('button', { name: 'Remove alternate unit 1' }).click();
    await dialog.getByRole('button', { name: 'Save Changes' }).click();
    await expect(dialog).toBeHidden({ timeout: 30_000 });

    const repaired = await openQuoteOf(page, buyer);
    const notice = resultIn(repaired, 'status', { name: 'Changes made when this quote was opened' });
    await expect(notice).toContainText(`no longer sold in ${crate}`, { timeout: 30_000 });
    await expect(notice).toContainText('40 KG at 300 each');
    await expect(repaired.getByRole('spinbutton', { name: `Quantity of ${fish}` })).toHaveValue('40');
    await expect(repaired.getByLabel(`Unit price of ${fish}`)).toHaveValue('300');
    await saveQuote(page, repaired, buyer);
  });
});

test.describe('credit notes in the unit the goods were sold in', () => {
  test('3 crates were sold: a crate and a half is credited in crates, over-crediting is refused in words', async ({
    page,
  }, testInfo) => {
    const order = testInfo.project.name === 'phone' ? 'E2E-CR-PHONE' : 'E2E-CR-DESKTOP';
    await open(page, '/admin/orders', /Web Shop Orders/);
    await page.getByPlaceholder(/Search Order #/).fill(order);
    const row = page.getByRole(testInfo.project.name === 'phone' ? 'listitem' : 'row').filter({ hasText: order });
    await expect(row).toBeVisible({ timeout: 30_000 });
    await clickUntilVisible(
      row.getByRole('link', { name: /Open order/ }),
      page.getByRole('heading', { name: new RegExp(order) }),
    );
    const panel = page.getByRole('region', { name: 'Credit notes' });
    await clickUntilVisible(
      panel.getByRole('button', { name: 'Issue credit note' }),
      panel.getByRole('form', { name: 'Issue credit note' }),
    );
    const form = panel.getByRole('form', { name: 'Issue credit note' });
    // What was sold is shown in crates, with the price for one crate.
    await expect(form).toContainText(/Sold\s*3/);
    await expect(form).toContainText(/Left\s*3/);
    await expect(form).toContainText(/Unit\s*E2ECRATE/);
    await expect(form).toContainText(/Price\s*KES 6,000\.00/);
    const credit = form.getByLabel('Credit (E2ECRATE)');
    await expect(credit).toHaveAttribute('step', '0.001');

    // More than is left: said in words, and nothing can be sent.
    await credit.fill('3.5');
    await expect(resultIn(form, 'alert').filter({ hasText: 'Only 3 E2ECRATE left to credit.' })).toBeVisible();
    await expect(form.getByRole('button', { name: 'Issue credit note' })).toBeDisabled();

    // A crate and a half is 30 kg of the 60 kg: 9,000.
    await credit.fill('1.5');
    await expect(resultIn(form, 'alert').filter({ hasText: 'Only 3 E2ECRATE left to credit.' })).toHaveCount(0);
    await expect(form).toContainText('Credit total: KES 9,000.00');
    await form.getByRole('button', { name: 'Issue credit note' }).click();
    await expect(saidIn(panel, /Credit note .* issued/)).toBeVisible({ timeout: 30_000 });
    await expect(panel.getByText(/KES 9,000\.00/).first()).toBeVisible();

    // Half of it is left, and it is offered in crates.
    await clickUntilVisible(
      panel.getByRole('button', { name: 'Issue credit note' }),
      panel.getByRole('form', { name: 'Issue credit note' }),
    );
    const issue = panel.getByRole('form', { name: 'Issue credit note' });
    await expect(issue).toContainText(/Left\s*1\.5/);
    await expect(issue).toContainText(/Unit\s*E2ECRATE/);
  });
});

test.describe('the shop sells fish by the kilogram', () => {
  test('half a kilo goes in the cart, a quantity can be typed, and more than is in stock is cut back in words', async ({
    page,
  }) => {
    await page.goto('/');
    const search = page.getByRole('textbox', { name: 'Search products, brands, or SKU' });
    await expect(search).toBeVisible({ timeout: 30_000 });
    await search.fill('Fish kg Shop');
    // Priced per kilogram, with what is in stock in kilograms.
    await expect(page.getByText('/ KG').first()).toBeVisible({ timeout: 30_000 });
    await expect(async () => {
      await page.getByRole('button', { name: 'Add Fish kg Shop to cart' }).click();
      await page.getByRole('button', { name: 'Shopping Cart' }).click();
      await expect(page.getByRole('heading', { name: 'Your Cart', exact: true })).toBeVisible({ timeout: 3000 });
    }).toPass({ timeout: 60_000 });
    const cart = page;
    const quantity = cart.getByRole('textbox', { name: 'quantity of Fish kg Shop' });
    await expect(quantity).toHaveValue('1');
    await expect(cart.getByText(/@ .*300/)).toBeVisible();

    // The buttons move by half a kilo.
    await cart.getByRole('button', { name: 'Less quantity of Fish kg Shop' }).click();
    await expect(quantity).toHaveValue('0.5');
    await expect(cart.getByText(/150/).first()).toBeVisible();
    await cart.getByRole('button', { name: 'More quantity of Fish kg Shop' }).click();
    await cart.getByRole('button', { name: 'More quantity of Fish kg Shop' }).click();
    await expect(quantity).toHaveValue('1.5');

    // A quantity is typed exactly, within three decimals.
    await quantity.fill('0.25');
    await quantity.press('Enter');
    await expect(quantity).toHaveValue('0.25');
    await expect(cart.getByText(/75/).first()).toBeVisible();

    // More than is in stock is cut back, and the person is told why.
    await quantity.fill('99');
    await quantity.press('Enter');
    await expect(quantity).toHaveValue('25.5');
    await expect(cart.getByText('Only 25.5 KG available.')).toBeVisible();
    await expect(cart.getByRole('button', { name: 'More quantity of Fish kg Shop' })).toBeDisabled();
    await noHorizontalScroll(page);
    await noInnerHorizontalScroll(page);
  });
});
