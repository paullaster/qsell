import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ISO_CURRENCIES } from './iso-currencies';

/**
 * Rule 29 (docs/PROJECT_RULES.md): no currency is ever defaulted in code, and the company's currency has one source.
 * This reads every source file and fails the build when a currency code is written where it must not be.
 */

const ROOT = process.cwd();

/** The only files that may name a currency code: the standard list, and what one provider or authority declares it carries (rule 29, point 7). */
const ALLOWED = new Set([
  'src/lib/iso-currencies.ts',
  'src/server/domains/payments/provider-currencies.ts',
  'src/server/domains/kra/etims-currency.ts',
  // The seed of a test company, not part of the product.
  'src/server/domains/finance/refund-test-kit.ts',
]);

function files(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === '.next' || name === 'e2e') continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) files(full, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.(test|spec)\.(ts|tsx)$/.test(name) && !name.endsWith('.d.ts')) out.push(relative(ROOT, full));
  }
  return out;
}

/** The code with its comments taken out (a comment may talk about a currency; code may not name one). */
function code(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' ')).replace(/(^|[^:'"`\\])\/\/[^\n]*/g, '$1');
}

const sources = [...files(join(ROOT, 'src')), ...files(join(ROOT, 'app'))].filter((f) => !ALLOWED.has(f));
const codes = ISO_CURRENCIES.map((c) => c.code);
/** Codes that are also plain words or labels in code ('ALL', 'TOP', 'TRY', ...) are only looked for next to the word currency. */
const COMMON = new Set(['ALL', 'TOP', 'TRY', 'PEN', 'CUP', 'MOP', 'SOS', 'LAK', 'MAD', 'DOP', 'BAM', 'NAD', 'ANG', 'AWG', 'ERN', 'GEL', 'HUF', 'ISK', 'LRD', 'LSL', 'MKD', 'MMK', 'MNT', 'NIO', 'PAB', 'PKR', 'RON', 'RSD', 'SBD', 'SCR', 'SRD', 'STN', 'SYP', 'SZL', 'TJS', 'TMT', 'TND', 'TTD', 'WST', 'XCD', 'XOF', 'XAF', 'XPF', 'YER', 'ZMW', 'ZWG', 'BIF', 'BOB', 'BRL', 'BSD', 'BTN', 'BWP', 'BYN', 'BZD', 'CDF', 'CLP', 'COP', 'CRC', 'CVE', 'CZK', 'DJF', 'DKK', 'DZD', 'EGP', 'ETB', 'FJD', 'FKP', 'GIP', 'GMD', 'GNF', 'GTQ', 'GYD', 'HKD', 'HNL', 'HRK', 'HTG', 'IDR', 'ILS', 'IQD', 'IRR', 'JMD', 'JOD', 'KGS', 'KHR', 'KMF', 'KPW', 'KRW', 'KWD', 'KYD', 'KZT', 'LBP', 'LKR', 'LYD', 'MDL', 'MGA', 'MOP', 'MRU', 'MUR', 'MVR', 'MWK', 'MXN', 'MYR', 'MZN', 'NOK', 'NPR', 'NZD', 'OMR', 'PGK', 'PHP', 'PLN', 'PYG', 'QAR', 'RUB', 'SAR', 'SDG', 'SEK', 'SGD', 'SHP', 'SLE', 'SSP', 'THB', 'TOP', 'TWD', 'UAH', 'UYU', 'UZS', 'VES', 'VND', 'VUV', 'AFN', 'ALL', 'AMD', 'AOA', 'ARS', 'AZN', 'BBD', 'BDT', 'BGN', 'BHD', 'BMD', 'BND']);
const NAMED = codes.filter((c) => !COMMON.has(c));

describe('rule 29: no currency is defaulted in code', () => {
  it('finds source files to read', () => {
    expect(sources.length).toBeGreaterThan(500);
  });

  it('never writes a currency code as a string or a label outside the places that declare one', () => {
    const found: string[] = [];
    const literal = new RegExp(`(['"\`])(?:[^'"\`\\n]*[^A-Za-z'"\`\\n])?(${NAMED.join('|')})(?:[^A-Za-z][^'"\`\\n]*)?\\1`);
    for (const file of sources) {
      code(readFileSync(join(ROOT, file), 'utf8')).split('\n').forEach((line, n) => {
        if (literal.test(line)) found.push(`${file}:${String(n + 1)}  ${line.trim().slice(0, 110)}`);
      });
    }
    expect(found, `A currency is never written in code (rule 29):\n${found.join('\n')}`).toEqual([]);
  });

  it('never gives a column, a type or a parameter a default currency', () => {
    const found: string[] = [];
    const defaults = /currency[A-Za-z]*\s*(?:=|\?\?|\|\|)\s*(['"`])[A-Z]{3}\1|urrency[^\n]*\.default\((['"`])[A-Z]{3}\2\)|DEFAULT '[A-Z]{3}'[^\n]*urrency|urrency[^\n]*DEFAULT '[A-Z]{3}'/;
    for (const file of sources) {
      code(readFileSync(join(ROOT, file), 'utf8')).split('\n').forEach((line, n) => {
        if (defaults.test(line)) found.push(`${file}:${String(n + 1)}  ${line.trim().slice(0, 110)}`);
      });
    }
    expect(found, `A currency is never defaulted (rule 29):\n${found.join('\n')}`).toEqual([]);
  });

  it('has no flag that says which currency is the base: the company has one source', () => {
    const schema = readFileSync(join(ROOT, 'src/server/db/drizzle/schema.ts'), 'utf8');
    expect(schema).not.toMatch(/is_base_currency/);
    expect(schema).not.toMatch(/currency:\s*text\('currency'\)[^\n]*\.default\(/);
  });

  it('types no currency as a fixed pair or set of codes', () => {
    const found: string[] = [];
    for (const file of sources) {
      code(readFileSync(join(ROOT, file), 'utf8')).split('\n').forEach((line, n) => {
        if (/['"][A-Z]{3}['"]\s*\|\s*['"][A-Z]{3}['"]/.test(line) && /urrency/.test(line)) found.push(`${file}:${String(n + 1)}  ${line.trim().slice(0, 110)}`);
      });
    }
    expect(found).toEqual([]);
  });
});
