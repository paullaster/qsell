import { describe, expect, it } from 'vitest';
import { parseTemplate, problemWith, renderTemplate, variablesUsed } from './engine';

const text = (source: string, values: Record<string, string>): string => {
  const out = renderTemplate(source, values);
  if (!out.ok) throw new Error(out.error);
  return out.text;
};

describe('email template language', () => {
  it('puts values in and leaves plain words alone', () => {
    expect(text('Hello {{name}}, order {{orderNumber}}.', { name: 'Wanjiku', orderNumber: 'ORD-1' })).toBe('Hello Wanjiku, order ORD-1.');
  });

  it('writes nothing for a value that was not given', () => {
    expect(text('A{{missing}}B', {})).toBe('AB');
  });

  it('does not run values as markup or as more template', () => {
    expect(text('{{who}}', { who: '{{#if x}}<b>' })).toBe('{{#if x}}<b>');
  });

  it('shows a part only when its value has something in it', () => {
    const source = 'Paid.{{#if code}} Code {{code}}.{{/if}}';
    expect(text(source, { code: '123' })).toBe('Paid. Code 123.');
    expect(text(source, { code: '' })).toBe('Paid.');
    expect(text(source, { code: '   ' })).toBe('Paid.');
    expect(text(source, {})).toBe('Paid.');
  });

  it('chooses between two parts with else, and shows a part when a value is empty with unless', () => {
    const source = '{{#if by}}Received by {{by}}.{{else}}Delivered.{{/if}}{{#unless by}} Thanks.{{/unless}}';
    expect(text(source, { by: 'Ann' })).toBe('Received by Ann.');
    expect(text(source, {})).toBe('Delivered. Thanks.');
  });

  it('allows one choice inside another', () => {
    const source = '{{#if a}}A{{#if b}}B{{else}}b{{/if}}{{else}}none{{/if}}';
    expect(text(source, { a: 'x', b: 'y' })).toBe('AB');
    expect(text(source, { a: 'x' })).toBe('Ab');
    expect(text(source, {})).toBe('none');
  });

  it('lists the variables a template uses, once each', () => {
    const parsed = parseTemplate('{{a}} {{#if b}}{{a}} {{c}}{{else}}{{d}}{{/if}}');
    expect(parsed.ok && variablesUsed(parsed.nodes)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('says plainly what is wrong with a template', () => {
    expect(problemWith('{{#if a}}text', ['a'])).toMatch(/never closed/);
    expect(problemWith('text{{/if}}', ['a'])).toMatch(/nothing open/);
    expect(problemWith('{{#if a}}x{{/unless}}', ['a'])).toMatch(/closed with/);
    expect(problemWith('{{else}}', [])).toMatch(/no “if”/);
    expect(problemWith('{{}}', [])).toMatch(/empty pair/);
    expect(problemWith('{{two words}}', [])).toMatch(/not understood/);
    expect(problemWith('oops {{name', ['name'])).toMatch(/not closed/);
    expect(problemWith('{{colour}} and {{size}}', ['name'])).toMatch(/not offered/);
    expect(problemWith('Hello {{name}}', ['name'])).toBeNull();
  });
});
