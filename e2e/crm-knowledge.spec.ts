import { saidIn } from './support/messages';
import { expect, test } from '@playwright/test';
import { clickUntilVisible, noHorizontalScroll, noNativeSelect, open } from './support/page';
import { pick } from './support/quotes';
import { inMenu } from './support/row-actions';

test.describe('CRM knowledge base', () => {
  test('a public article is written, refused until its summary fits, published, read on the public help pages without signing in, and taken down', async ({ page, browser }, testInfo) => {
    test.slow();
    const tag = `${testInfo.project.name === 'phone' ? 'P' : 'D'}${String(Date.now()).slice(-7)}`;
    const title = `Resetting your password ${tag}`;
    await open(page, '/admin/hub/crm', /CRM/);
    await expect(page.getByRole('link', { name: /Knowledge/ }).first()).toBeVisible({ timeout: 30_000 });
    await open(page, '/admin/crm/knowledge', 'Knowledge');
    await noNativeSelect(page);
    await noHorizontalScroll(page);

    await clickUntilVisible(page.getByRole('button', { name: 'Write an article' }), page.getByRole('dialog', { name: 'Write an article' }));
    const dialog = page.getByRole('dialog', { name: 'Write an article' });
    await dialog.getByLabel('Title').fill(title);
    await dialog.getByLabel('The article').fill('## Steps\n\nOpen the sign-in page.\n\n- Choose Forgotten password\n- Follow the link we email you');
    await pick(page, dialog.getByRole('combobox', { name: 'For' }), 'Everyone', /Everyone/);
    await dialog.getByLabel('Summary').fill('Too short.');
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('status').filter({ hasText: `${title} was saved as a draft` })).toBeVisible({ timeout: 30_000 });

    await page.getByRole('searchbox', { name: 'Search', exact: true }).fill(tag);
    const row = page.getByTestId('article-row').filter({ hasText: title }).first();
    await expect(row).toBeVisible({ timeout: 30_000 });
    await row.getByRole('button', { name: 'Publish' }).click();
    await expect(page.getByRole('alert').filter({ hasText: /70 to 160/ })).toBeVisible({ timeout: 30_000 });

    await row.getByRole('button', { name: 'Edit' }).click();
    const edit = page.getByRole('dialog', { name: title });
    await edit.getByLabel('Summary').fill('How to get back into your account if you forget your password, in three short steps you can follow on any phone.');
    await edit.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('status').filter({ hasText: `${title} was saved` })).toBeVisible({ timeout: 30_000 });
    await page.getByTestId('article-row').filter({ hasText: title }).first().getByRole('button', { name: 'Publish' }).click();
    await expect(page.getByRole('status').filter({ hasText: `${title} is published` })).toBeVisible({ timeout: 30_000 });

    // A visitor with no sign-in reads it, sees headings and a list as text, and can say it helped.
    const guest = await browser.newContext();
    const visitor = await guest.newPage();
    const slug = `resetting-your-password-${tag.toLowerCase()}`;
    await visitor.goto(`/help/articles/${slug}`);
    await expect(visitor.getByRole('heading', { name: title, level: 1 })).toBeVisible({ timeout: 60_000 });
    await expect(visitor.getByRole('heading', { name: 'Steps', level: 2 })).toBeVisible();
    await expect(visitor.getByRole('listitem').filter({ hasText: 'Choose Forgotten password' })).toBeVisible();
    await expect(visitor.locator('script[type="application/ld+json"]').first()).toBeAttached();
    expect(await visitor.locator('link[rel="canonical"]').getAttribute('href')).toContain(`/help/articles/${slug}`);
    await visitor.getByRole('button', { name: 'Yes' }).click();
    await expect(saidIn(visitor, 'Thank you for telling us.')).toBeVisible({ timeout: 30_000 });
    await visitor.goto('/help/articles');
    await expect(visitor.getByRole('link', { name: title })).toBeVisible({ timeout: 30_000 });

    // Taken down, it is no longer there.
    await inMenu(page, page.getByTestId('article-row').filter({ hasText: title }).first(), 'Take down');
    await expect(page.getByRole('status').filter({ hasText: 'is taken down' })).toBeVisible({ timeout: 30_000 });
    expect((await visitor.goto(`/help/articles/${slug}`))?.status()).toBe(404);
    await guest.close();
  });
});
