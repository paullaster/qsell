import { DEFAULT_COMPANY_SUPPORT_CONFIG } from './defaults';
import {
  SUPPORT_CEILINGS,
  SUPPORT_CHANNEL_KINDS,
  SUPPORT_LIMITS,
  type SupportLimits,
  type CompanySupportConfig,
  type SupportChannel,
  type SupportChannelKind,
  type SupportFaq,
  type SupportGuarantee,
} from './types';

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function textOr(value: unknown, max: number, fallback: string): string {
  return text(value, max) || fallback;
}

/** Only http(s) links survive, so a stored `javascript:` URL can never reach an href. */
function safeHttpUrl(value: unknown, L: SupportLimits): string {
  const raw = text(value, L.url);
  if (!raw) return '';
  try {
    const u = new URL(raw);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.toString() : '';
  } catch {
    return '';
  }
}

function itemId(value: unknown, prefix: string, index: number): string {
  const id = text(value, 64);
  return id || `${prefix}-${index}`;
}

function sanitizeChannels(raw: unknown, L: SupportLimits): SupportChannel[] {
  if (!Array.isArray(raw)) return [];
  const out: SupportChannel[] = [];
  for (const [index, item] of raw.entries()) {
    if (!isPlainObject(item)) continue;
    const value = text(item.value, L.value);
    if (!value) continue;
    const kind = (SUPPORT_CHANNEL_KINDS as readonly unknown[]).includes(item.kind)
      ? (item.kind as SupportChannelKind)
      : 'other';
    out.push({
      id: itemId(item.id, 'channel', index),
      kind,
      label: text(item.label, L.label),
      value,
      detail: text(item.detail, L.detail),
      url: safeHttpUrl(item.url, L),
    });
    if (out.length >= L.channels) break;
  }
  return out;
}

function sanitizeGuarantees(raw: unknown, L: SupportLimits): SupportGuarantee[] {
  if (!Array.isArray(raw)) return [];
  const out: SupportGuarantee[] = [];
  for (const [index, item] of raw.entries()) {
    if (!isPlainObject(item)) continue;
    const body = text(item.text, L.guarantee);
    if (!body) continue;
    out.push({ id: itemId(item.id, 'guarantee', index), text: body });
    if (out.length >= L.guarantees) break;
  }
  return out;
}

function sanitizeFaqs(raw: unknown, L: SupportLimits): SupportFaq[] {
  if (!Array.isArray(raw)) return [];
  const out: SupportFaq[] = [];
  for (const [index, item] of raw.entries()) {
    if (!isPlainObject(item)) continue;
    const question = text(item.question, L.question);
    const answer = text(item.answer, L.answer);
    if (!question || !answer) continue;
    out.push({ id: itemId(item.id, 'faq', index), question, answer });
    if (out.length >= L.faqs) break;
  }
  return out;
}

/**
 * Normalize stored/submitted support JSON into a complete config.
 * Never throws; incomplete rows (no value / no answer) are dropped, titles fall back to defaults.
 */
export function resolveSupportConfig(raw: unknown): CompanySupportConfig {
  const source = isPlainObject(raw) ? raw : {};
  const d = DEFAULT_COMPANY_SUPPORT_CONFIG;
  const L = resolveSupportLimits(source.limits);
  return {
    name: textOr(source.name, L.name, d.name),
    subtitle: text(source.subtitle, L.subtitle),
    channels: sanitizeChannels(source.channels, L),
    guaranteesTitle: textOr(source.guaranteesTitle, L.title, d.guaranteesTitle),
    guarantees: sanitizeGuarantees(source.guarantees, L),
    faqsTitle: textOr(source.faqsTitle, L.title, d.faqsTitle),
    faqs: sanitizeFaqs(source.faqs, L),
    limits: L,
  };
}

/** The company's limits where it has set them (whole numbers from 1 up to the ceiling), the shipped ones for the rest. */
export function resolveSupportLimits(raw: unknown): SupportLimits {
  const source = isPlainObject(raw) ? raw : {};
  const out: SupportLimits = { ...SUPPORT_LIMITS };
  for (const key of Object.keys(SUPPORT_LIMITS) as (keyof SupportLimits)[]) {
    const v = source[key];
    if (typeof v === 'number' && Number.isInteger(v) && v >= 1) out[key] = Math.min(v, SUPPORT_CEILINGS[key]);
  }
  return out;
}

function lengthOf(value: unknown): number {
  return typeof value === 'string' ? value.trim().length : 0;
}

/**
 * What would be cut or dropped by the limits, in the words the screen shows, so a save can be refused
 * and the person told which field to shorten. Nothing is ever cut without being said.
 */
export function supportOverLimits(raw: unknown): string[] {
  const source = isPlainObject(raw) ? raw : {};
  const L = resolveSupportLimits(source.limits);
  const problems: string[] = [];
  const text1 = (label: string, value: unknown, max: number) => {
    const n = lengthOf(value);
    if (n > max) problems.push(`${label} has ${String(n)} characters; the limit is ${String(max)}.`);
  };
  text1('The section name', source.name, L.name);
  text1('The subtitle', source.subtitle, L.subtitle);
  text1('The guarantees heading', source.guaranteesTitle, L.title);
  text1('The questions heading', source.faqsTitle, L.title);
  const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
  const count = (label: string, n: number, max: number) => {
    if (n > max) problems.push(`There are ${String(n)} ${label}; the limit is ${String(max)}.`);
  };
  const channels = list(source.channels).filter(isPlainObject);
  count('contact channels', channels.length, L.channels);
  channels.forEach((c, i) => {
    text1(`Channel ${String(i + 1)} heading`, c.label, L.label);
    text1(`Channel ${String(i + 1)} value`, c.value, L.value);
    text1(`Channel ${String(i + 1)} note`, c.detail, L.detail);
    text1(`Channel ${String(i + 1)} link`, c.url, L.url);
  });
  const guarantees = list(source.guarantees).filter(isPlainObject);
  count('guarantees', guarantees.length, L.guarantees);
  guarantees.forEach((g, i) => text1(`Guarantee ${String(i + 1)}`, g.text, L.guarantee));
  const faqs = list(source.faqs).filter(isPlainObject);
  count('questions', faqs.length, L.faqs);
  faqs.forEach((f, i) => {
    text1(`Question ${String(i + 1)}`, f.question, L.question);
    text1(`Answer ${String(i + 1)}`, f.answer, L.answer);
  });
  return problems;
}

/** True when there is anything to show; the storefront hides its help entry points otherwise. */
export function hasSupportContent(support: CompanySupportConfig): boolean {
  return support.channels.length > 0 || support.guarantees.length > 0 || support.faqs.length > 0;
}

/** Link target for a channel, or null when it should render as plain text. */
export function supportChannelHref(channel: SupportChannel): string | null {
  const value = channel.value.trim();
  const digits = value.replace(/[^\d]/g, '');
  switch (channel.kind) {
    case 'phone':
      return digits ? `tel:${value.startsWith('+') ? '+' : ''}${digits}` : null;
    case 'sms':
      return digits ? `sms:${value.startsWith('+') ? '+' : ''}${digits}` : null;
    case 'whatsapp':
      return digits ? `https://wa.me/${digits}` : null;
    case 'email':
      return /^[^\s@]+@[^\s@]+$/.test(value) ? `mailto:${value}` : null;
    case 'telegram': {
      const handle = value.replace(/^@/, '');
      return /^[A-Za-z0-9_]{3,64}$/.test(handle)
        ? `https://t.me/${handle}`
        : safeHttpUrl(value, SUPPORT_CEILINGS) || null;
    }
    case 'website':
      return channel.url || safeHttpUrl(value, SUPPORT_CEILINGS) || null;
    case 'location':
    case 'other':
      return channel.url || null;
  }
}
