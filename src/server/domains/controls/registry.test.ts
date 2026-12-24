import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CONTROLS, controlsOf } from './registry';

const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) => {
    const path = join(dir, n);
    if (statSync(path).isDirectory()) return files(path);
    return n.endsWith('.ts') && !n.includes('.test.') ? [path] : [];
  });

describe('the separations of duty a company may relax', () => {
  it('have unique keys, plain words and a concern', () => {
    expect(new Set(CONTROLS.map((c) => c.key)).size).toBe(CONTROLS.length);
    for (const c of CONTROLS) {
      expect(c.label.length).toBeGreaterThan(20);
      expect(c.hint).toMatch(/^Left off/);
    }
    expect(controlsOf('stock').length).toBeGreaterThan(0);
  });

  it('are each asked for by the code or the database, so a switch on a settings page does something', () => {
    const code = files('src/server').map((f) => readFileSync(f, 'utf8')).join('\n') + readdirSync('drizzle').filter((n) => n.endsWith('.sql')).map((n) => readFileSync(join('drizzle', n), 'utf8')).join('\n');
    for (const c of CONTROLS) expect(code.includes(`'${c.key}'`), c.key).toBe(true);
  });
});
