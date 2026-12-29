import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import pending from './adoption-pending.json';

/**
 * Section 31 of the project rules: a result is told through the shared feedback system, never by an alert or status element
 * of a screen's own, and never by the browser's alert or confirm. Screens that were written before the rule are named in
 * `adoption-pending.json`. The list only shrinks: a file moved to the feedback system must be taken off it, and a new
 * file may not be added to it.
 */
const ROOT = process.cwd();
const FOUND = /role=(?:\{)?["'`](?:alert|status)["'`]|\bwindow\.(?:alert|confirm)\(|(?<![.\w])(?:alert|confirm)\(/;
const EXEMPT = [`src${sep}components${sep}feedback${sep}`, `src${sep}components${sep}loading${sep}`, `src${sep}components${sep}ui${sep}FeedbackFocus`];

function sources(dir: string): string[] {
  return readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'node_modules' || entry.name.startsWith('.') ? [] : sources(path);
    return /\.tsx?$/.test(entry.name) && !/\.(test|spec)\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

const found = ['src', 'app']
  .flatMap(sources)
  .filter((file) => !EXEMPT.some((prefix) => file.startsWith(prefix)))
  .filter((file) => FOUND.test(readFileSync(join(ROOT, file), 'utf8')))
  .map((file) => relative('.', file).split(sep).join('/'))
  .sort();

describe('every result goes through the feedback system', () => {
  it('has no screen outside the pending list that builds its own alert or status', () => {
    const listed = new Set<string>(pending);
    expect(found.filter((file) => !listed.has(file)), 'Tell this through useFeedback() instead of an alert or status element of its own').toEqual([]);
  });
  it('has nothing on the pending list that has already been moved', () => {
    const present = new Set(found);
    expect((pending as string[]).filter((file) => !present.has(file)), 'These files are clean now: take them off adoption-pending.json').toEqual([]);
  });
});
