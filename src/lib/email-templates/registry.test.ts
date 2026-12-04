import { describe, expect, it } from 'vitest';
import { problemWith, renderTemplate } from './engine';
import { EMAIL_TEMPLATES, sampleValues, templateOf, variablesOf } from './registry';
import { EMAIL_DOMAINS, FIELD_KEYS } from './types';

describe('the email template registry', () => {
  it('has a unique key for every template and a known domain', () => {
    const keys = EMAIL_TEMPLATES.map((t) => t.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const t of EMAIL_TEMPLATES) expect(EMAIL_DOMAINS.map((d) => d.code)).toContain(t.domain);
  });

  it('writes every default in the template language and uses only the values it offers', () => {
    const problems: string[] = [];
    for (const t of EMAIL_TEMPLATES) {
      const allowed = variablesOf(t).map((v) => v.key);
      for (const f of FIELD_KEYS) {
        const text = t.defaults[f];
        if (!t.fields.includes(f) && text !== '') problems.push(`${t.key}.${f} has text but is not editable`);
        const problem = problemWith(text, allowed);
        if (problem !== null) problems.push(`${t.key}.${f}: ${problem}`);
      }
    }
    expect(problems).toEqual([]);
  });

  it('gives every template a subject, and a message or a heading, with its sample values', () => {
    for (const t of EMAIL_TEMPLATES) {
      const values = sampleValues(t);
      const subject = renderTemplate(t.defaults.subject, values);
      expect(subject.ok && subject.text.trim() !== '', t.key).toBe(true);
      const shown = [t.defaults.heading, t.defaults.body].map((s) => renderTemplate(s, values)).map((r) => (r.ok ? r.text.trim() : ''));
      expect(shown.some((s) => s !== '') || t.fields.length < 6, t.key).toBe(true);
    }
  });

  it('names every template and says when it is sent', () => {
    for (const t of EMAIL_TEMPLATES) {
      expect(t.name.trim(), t.key).not.toBe('');
      expect(t.when.trim(), t.key).not.toBe('');
    }
  });

  it('finds a template by key', () => {
    expect(templateOf('account_password_reset')?.domain).toBe('accounts');
    expect(templateOf('nope')).toBeNull();
  });
});
