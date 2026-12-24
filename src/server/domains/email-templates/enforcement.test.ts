import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { EMAIL_TEMPLATES, templateOf } from '@/lib/email-templates/registry';

/**
 * The rule that every email is an editable template (docs/PROJECT_RULES.md, section 15), kept by the build: a file that sends an email
 * must get its words from the templates module, every key it names must be registered, and every registered template must be used.
 */
const ROOT = path.join(process.cwd(), 'src');

function sources(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sources(full);
    return /\.(ts|tsx)$/.test(entry.name) && !/\.test\.(ts|tsx)$/.test(entry.name) ? [full] : [];
  });
}

const files = sources(ROOT).map((file) => ({ file: path.relative(process.cwd(), file), text: fs.readFileSync(file, 'utf8') }));
const SENDS = /\b[eE]mail\w*(?:\(\))?\.send\(/;
const DOOR = /email-templates\/compose|newsletter\/emails|from '\.\/emails'/;

describe('every email is a template', () => {
  it('sends only words that came through the templates module', () => {
    const outside = files
      .filter((f) => !f.file.startsWith(path.join('src', 'server', 'adapters')) && !f.file.startsWith(path.join('src', 'server', 'ports')))
      .filter((f) => SENDS.test(f.text) && !DOOR.test(f.text))
      .map((f) => f.file);
    expect(outside).toEqual([]);
  });

  it('names only templates that exist', () => {
    const unknown: string[] = [];
    for (const f of files) {
      if (f.file.startsWith(path.join('src', 'lib', 'email-templates')) || f.file.startsWith(path.join('src', 'server', 'domains', 'email-routing')) || f.file.startsWith(path.join('src', 'server', 'domains', 'controls'))) continue;
      for (const m of f.text.matchAll(/\bkey: '([a-z][a-z0-9_]*)'/g)) {
        const key = m[1] ?? '';
        // Only keys that look like an email template are checked; other code has its own `key` fields.
        if (/^(account|shop|quote|invoice|delivery|vendor|newsletter|order_sla)_/.test(key) && templateOf(key) === null) unknown.push(`${f.file}: ${key}`);
      }
    }
    expect(unknown).toEqual([]);
  });

  it('uses every template somewhere', () => {
    const dynamic = ['vendor_prequal_', 'vendor_requisition_'];
    const body = files.filter((f) => !f.file.startsWith(path.join('src', 'lib', 'email-templates', 'defs'))).map((f) => f.text).join('\n');
    const unused = EMAIL_TEMPLATES.filter((t) => !body.includes(`'${t.key}'`) && !dynamic.some((p) => t.key.startsWith(p) && body.includes(`\`${p}$`))).map((t) => t.key);
    expect(unused).toEqual([]);
  });
});
