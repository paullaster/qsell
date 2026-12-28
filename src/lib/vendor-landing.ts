/**
 * Where a vendor goes after signing in: only inside the portal, and never back
 * to the sign-up or sign-in pages, which are for people with no vendor business yet.
 */
export function vendorLanding(callbackUrl: string | null | undefined): string {
  const to = callbackUrl ?? '';
  const inside = /^\/vendor(\/|\?|$)/.test(to) && !/^\/vendor\/(register|login)(\/|\?|#|$)/.test(to);
  return inside ? to : '/vendor';
}
