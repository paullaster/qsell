import { expect, test } from '@playwright/test';

// A person who is not signed in, so the sign-in screen is the one under test.
test.use({ storageState: { cookies: [], origins: [] } });

test.describe('feedback is brought into view and focused', () => {
  test('a refused sign-in lands the reader on the error', async ({ page }) => {
    await page.goto('/login');
    await expect(async () => {
      await page.getByPlaceholder('Email').fill('nobody@example.test');
      await page.getByPlaceholder('Password').fill('not-the-password-1');
      await page.getByRole('button', { name: /sign in|log in/i }).click();
      const alert = page.getByRole('alert').filter({ hasText: /\w/ }).first();
      await expect(alert).toBeVisible({ timeout: 6000 });
      await expect(alert).toBeFocused({ timeout: 3000 });
      await expect(alert).toBeInViewport();
    }).toPass({ timeout: 60_000 });
  });
});
