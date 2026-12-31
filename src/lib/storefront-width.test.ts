import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('the shop column', () => {
  it('takes 95% of the window with no fixed maximum width', () => {
    const css = readFileSync('app/globals.css', 'utf8');
    const rule = /\.storefront-shell\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(rule).toMatch(/width:\s*95%/);
    expect(rule).not.toMatch(/max-width/);
  });
});
