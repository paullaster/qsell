import type { Locator, Page } from '@playwright/test';

/**
 * Where a result is told. Section 31 of the project rules puts results in the page's notification area, no longer inside the
 * form that caused them, so a spec looks in the scope it was given and in that area. Only the words and the kind are checked.
 */
export function resultIn(scope: Locator | Page, role: 'alert' | 'status', options?: Parameters<Locator['getByRole']>[1]): Locator {
  const maybe = scope as Partial<Locator>;
  const page = typeof maybe.page === 'function' ? maybe.page() : (scope as Page);
  return scope.getByRole(role, options).or(page.getByRole('region', { name: 'Notifications' }).getByRole(role, options));
}

/** A sentence a screen told after something was done: in the scope it was given, or in the notification area. */
export function saidIn(scope: Locator | Page, text: string | RegExp): Locator {
  const maybe = scope as Partial<Locator>;
  const page = typeof maybe.page === 'function' ? maybe.page() : (scope as Page);
  return scope.getByText(text).or(page.getByRole('region', { name: 'Notifications' }).getByText(text));
}
