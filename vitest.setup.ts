import '@testing-library/jest-dom/vitest';
import { afterAll, beforeAll, vi } from 'vitest';
import postgres from 'postgres';

// A test never sends real mail, whatever the shell or a .env file says about the mail server.
process.env.EMAIL_DRIVER = 'console';

// jsdom has no layout, so it lacks a few browser features that components use. These stand-ins do
// nothing; a test that cares replaces them. (Node-only test files skip this.)
if (typeof window !== 'undefined') {
  Object.defineProperty(Element.prototype, 'scrollIntoView', {
    value: vi.fn(),
    configurable: true,
  });
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
      onchange: null,
    }),
  });
  class FakeIntersectionObserver {
    readonly root = null;
    readonly rootMargin = '';
    readonly thresholds = [];
    observe = vi.fn();
    unobserve = vi.fn();
    disconnect = vi.fn();
    takeRecords = vi.fn(() => []);
  }
  Object.defineProperty(globalThis, 'IntersectionObserver', {
    configurable: true,
    value: FakeIntersectionObserver,
  });
}

// Test files share one database and run one after another. "The company" is the active one touched last, and some files add a company
// of their own, which then stays the newest: the next file would be handed that stranger (its order numbers start again at 1, and an
// order number is unique across the database). So every file starts and ends with the first company made as the newest, and a file that
// wants a company of its own still makes it after that.
const testDatabase = process.env.TEST_DATABASE_URL;
if (typeof window === 'undefined' && testDatabase !== undefined && testDatabase !== '') {
  // The database client reads its address when it is first imported, which for some files is before they set it themselves; with no
  // address it falls back to a default password. Setting it here, before any file's imports, makes every file use the test database.
  process.env.DATABASE_URL = testDatabase;
  const putFirstCompanyForward = async (): Promise<void> => {
    const sql = postgres(testDatabase, { max: 1, onnotice: () => undefined });
    try {
      await sql`UPDATE company_settings SET updated_at = clock_timestamp() WHERE id = (SELECT id FROM company_settings WHERE is_active ORDER BY created_at, id LIMIT 1)`;
    } catch {
      // No such table yet (a unit test run against an empty database): nothing to put forward.
    } finally {
      await sql.end({ timeout: 2 });
    }
  };
  // A purchase order line takes its tax from one of the company's tax rules, so a rule of 16% is there for any test that writes one.
  const ensureStandardRate = async (): Promise<void> => {
    const sql = postgres(testDatabase, { max: 1, onnotice: () => undefined });
    try {
      await sql`INSERT INTO tax_categories (id, name, code, rate, type) VALUES ('test-vat-16', 'VAT', 'TEST-VAT-16', 16, 'vat') ON CONFLICT DO NOTHING`;
    } catch {
      // No such table yet: nothing to add.
    } finally {
      await sql.end({ timeout: 2 });
    }
  };
  // The company's currency is chosen once, with the books (rule 29): nothing in the product assumes one. A test company is set up the way a
  // real one is, so a document made in a test takes the company's currency like any other. Tests that check a company with no currency
  // chosen make a company of their own.
  const ensureCompanyCurrency = async (): Promise<void> => {
    const sql = postgres(testDatabase, { max: 1, onnotice: () => undefined });
    try {
      await sql`INSERT INTO company_settings (legal_name, trading_name, email, phone, street_address, city, county_or_state, postal_code, country, primary_color, accent_color, ui_config)
        SELECT 'Company', 'Company', 'admin@localhost', '', '', '', '', '', '', '#111827', '#4F46E5', '{}'::jsonb
        WHERE NOT EXISTS (SELECT 1 FROM company_settings WHERE is_active)`;
      await sql`INSERT INTO currencies (code, name, symbol, decimal_digits, exchange_rate, is_enabled) VALUES ('KES', 'Kenyan Shilling', 'KSh', 2, 1, true) ON CONFLICT (code) DO NOTHING`;
      await sql`INSERT INTO finance_settings (company_id, base_currency)
        SELECT id, 'KES' FROM company_settings WHERE is_active ORDER BY created_at, id LIMIT 1
        ON CONFLICT (company_id) DO NOTHING`;
    } catch {
      // No such table yet (a unit test run against an empty database): nothing to set up.
    } finally {
      await sql.end({ timeout: 2 });
    }
  };
  beforeAll(ensureCompanyCurrency);
  beforeAll(ensureStandardRate);
  beforeAll(putFirstCompanyForward);
  afterAll(putFirstCompanyForward);
}
