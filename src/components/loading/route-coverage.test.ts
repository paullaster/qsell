import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Section 31 of the project rules: every page opens on a skeleton. Next shows the nearest `loading.tsx` above a page while it
 * streams in. A page that returns a 404 or a redirect from inside its own render cannot sit under one: once a skeleton has
 * been sent the status is already 200. Those pages are named here, with the reason, and the list only shrinks.
 */
const APP = join(process.cwd(), 'app');
const EXEMPT: Record<string, string> = {
  'app/(store)/': 'the public shop answers 404 and redirects with the right status, which streaming a skeleton would turn into 200',
  'app/quote/': 'an unknown quote link must answer 404, which streaming a skeleton would turn into 200',
  'app/@modal/': 'modals open over a page that already has its skeleton',
};

function pages(dir: string, rel: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (!entry.isDirectory()) return [];
    return pages(join(dir, entry.name), `${rel}${entry.name}/`);
  }).concat(existsSync(join(dir, 'page.tsx')) ? [rel] : []);
}

function covered(rel: string): boolean {
  const parts = rel.split('/').filter((p) => p !== '');
  for (let i = parts.length; i >= 1; i -= 1) {
    if (existsSync(join(APP, ...parts.slice(0, i), 'loading.tsx'))) return true;
  }
  return false;
}

const uncovered = pages(APP, 'app/').filter((rel) => rel !== 'app/' && !covered(rel.slice('app/'.length)));

describe('every page opens on a skeleton', () => {
  it('has a loading.tsx at or above every page, except the pages named with a reason', () => {
    const unexplained = uncovered.filter((rel) => !Object.keys(EXEMPT).some((prefix) => rel.startsWith(prefix)));
    expect(unexplained, 'Add a loading.tsx at or above these pages').toEqual([]);
  });
  it('names no exemption that no longer applies', () => {
    const stale = Object.keys(EXEMPT).filter((prefix) => !uncovered.some((rel) => rel.startsWith(prefix)));
    expect(stale, 'These exemptions are no longer needed: remove them').toEqual([]);
  });
});
