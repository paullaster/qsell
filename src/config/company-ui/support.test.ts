import { describe, expect, it } from 'vitest';
import { resolveCompanyUiConfig, toCompanyUiConfigRaw } from './resolve';
import { SUPPORT_CEILINGS, SUPPORT_LIMITS } from './types';
import { hasSupportContent, resolveSupportConfig, resolveSupportLimits, supportChannelHref, supportOverLimits } from './support';

describe('resolveSupportConfig', () => {
  it('ships no content by default, only section names', () => {
    const s = resolveSupportConfig(undefined);
    expect(s.channels).toEqual([]);
    expect(s.guarantees).toEqual([]);
    expect(s.faqs).toEqual([]);
    expect(hasSupportContent(s)).toBe(false);
    expect(s.name).toBe('Help & Support');
  });

  it('honours custom names and falls back when blank', () => {
    const s = resolveSupportConfig({
      name: ' Concierge ',
      guaranteesTitle: '  ',
      faqsTitle: 'Q&A',
    });
    expect(s.name).toBe('Concierge');
    expect(s.guaranteesTitle).toBe('Our Customer Guarantees');
    expect(s.faqsTitle).toBe('Q&A');
  });

  it('drops incomplete rows and unsafe urls, and caps list sizes', () => {
    const s = resolveSupportConfig({
      channels: [
        { id: 'a', kind: 'location', value: 'Westlands', url: 'javascript:alert(1)' },
        { kind: 'bogus', value: 'x' },
        { kind: 'email', value: '' },
        ...Array.from({ length: 40 }, (_, i) => ({ kind: 'phone', value: `+2547000000${i}` })),
      ],
      faqs: [
        { question: 'Q', answer: '' },
        { question: 'Q2', answer: 'A2' },
      ],
      guarantees: [{ text: ' ' }, { text: 'Genuine' }],
    });
    expect(s.channels[0]).toMatchObject({ id: 'a', url: '' });
    expect(s.channels[1]?.kind).toBe('other');
    expect(s.channels).toHaveLength(SUPPORT_LIMITS.channels);
    expect(s.faqs).toHaveLength(1);
    expect(s.guarantees).toHaveLength(1);
  });

  it('round-trips through the company ui config', () => {
    const cfg = resolveCompanyUiConfig({ support: { faqs: [{ question: 'Q', answer: 'A' }] } });
    const again = resolveCompanyUiConfig(toCompanyUiConfigRaw(cfg));
    expect(again.support.faqs).toHaveLength(1);
  });
});

describe('the company\'s own limits', () => {
  it('start at the shipped values and take a company\'s whole numbers up to the ceiling', () => {
    expect(resolveSupportLimits(undefined)).toEqual(SUPPORT_LIMITS);
    const l = resolveSupportLimits({ guarantee: 900, answer: 9_999_999, faqs: 0, name: 12.5, channels: 'many' });
    expect(l.guarantee).toBe(900);
    expect(l.answer).toBe(SUPPORT_CEILINGS.answer);
    expect(l.faqs).toBe(SUPPORT_LIMITS.faqs);
    expect(l.name).toBe(SUPPORT_LIMITS.name);
    expect(l.channels).toBe(SUPPORT_LIMITS.channels);
  });
  it('are used when the section is cleaned and are kept with it', () => {
    const s = resolveSupportConfig({ limits: { guarantee: 5 }, guarantees: [{ text: 'Genuine parts' }] });
    expect(s.limits.guarantee).toBe(5);
    expect(s.guarantees[0]?.text).toBe('Genui');
    expect(resolveCompanyUiConfig({ support: { limits: { guarantee: 5 } } }).support.limits.guarantee).toBe(5);
  });
  it('are checked before saving: every field that is too long or too many is named, nothing is left to be cut quietly', () => {
    const long = 'x'.repeat(SUPPORT_LIMITS.guarantee + 1);
    const over = supportOverLimits({
      guarantees: [{ text: 'fine' }, { text: long }],
      faqs: [{ question: 'Q', answer: 'y'.repeat(SUPPORT_LIMITS.answer + 1) }],
      channels: Array.from({ length: SUPPORT_LIMITS.channels + 1 }, () => ({ kind: 'phone', value: '0700' })),
    });
    expect(over).toContain(`Guarantee 2 has ${String(long.length)} characters; the limit is ${String(SUPPORT_LIMITS.guarantee)}.`);
    expect(over.some((m) => m.startsWith('Answer 1 has'))).toBe(true);
    expect(over).toContain(`There are ${String(SUPPORT_LIMITS.channels + 1)} contact channels; the limit is ${String(SUPPORT_LIMITS.channels)}.`);
    expect(supportOverLimits({ guarantees: [{ text: 'fine' }] })).toEqual([]);
    expect(supportOverLimits({ limits: { guarantee: 4 }, guarantees: [{ text: 'fine' }, { text: 'longer' }] })).toHaveLength(1);
  });
});

describe('supportChannelHref', () => {
  const ch = (kind: string, value: string, url = '') =>
    ({ id: '1', kind, label: '', value, detail: '', url }) as Parameters<
      typeof supportChannelHref
    >[0];
  it('builds links per kind', () => {
    expect(supportChannelHref(ch('phone', '+254 712 345 678'))).toBe('tel:+254712345678');
    expect(supportChannelHref(ch('whatsapp', '+254 712-345-678'))).toBe(
      'https://wa.me/254712345678',
    );
    expect(supportChannelHref(ch('email', 'a@b.co'))).toBe('mailto:a@b.co');
    expect(supportChannelHref(ch('email', 'not an email'))).toBeNull();
    expect(supportChannelHref(ch('location', 'Westlands'))).toBeNull();
    expect(supportChannelHref(ch('location', 'Westlands', 'https://maps.example/x'))).toBe(
      'https://maps.example/x',
    );
  });
});
