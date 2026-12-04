import { describe, expect, it } from 'vitest';
import { EMPTY_CONTENT } from '@/lib/email-templates/types';
import { drawMessage } from './message';

const parts = { ...EMPTY_CONTENT, subject: 'Hello  there ', heading: 'A <b> heading', greeting: 'Hi Ann,', body: 'First line.\n\nSecond & last.', cta: 'Open it', footer: 'Small print' };

describe('drawing an email from its parts', () => {
  it('escapes every part, makes a paragraph at each blank line, and keeps the subject on one line', () => {
    const m = drawMessage(parts, { actionUrl: 'https://x.test/a?b=1&c=2' });
    expect(m.subject).toBe('Hello there');
    expect(m.html).toContain('A &lt;b&gt; heading');
    expect(m.html).toContain('<p style="margin:0 0 20px">First line.</p>');
    expect(m.html).toContain('Second &amp; last.');
    expect(m.html).toContain('href="https://x.test/a?b=1&amp;c=2"');
  });

  it('writes the same words as plain text, with the rows and the link', () => {
    const m = drawMessage(parts, { actionUrl: 'https://x.test', details: [['Order', 'ORD-1'], ['and 2 more', '']] });
    expect(m.text).toBe('A <b> heading\n\nHi Ann,\n\nFirst line.\n\nSecond & last.\n\nOrder: ORD-1\nand 2 more\n\nOpen it: https://x.test\n\nSmall print');
  });

  it('leaves out the greeting, the button and the small print when they are empty', () => {
    const m = drawMessage({ ...parts, greeting: '', cta: '', footer: '' }, { actionUrl: 'https://x.test' });
    expect(m.html).not.toContain('Hi Ann');
    expect(m.html).not.toContain('<a ');
    expect(m.html).not.toContain('Small print');
    expect(m.text).not.toContain('https://x.test');
  });

  it('leaves out the button when there is no address to open', () => {
    expect(drawMessage(parts, { actionUrl: '' }).html).not.toContain('<a ');
  });
});
