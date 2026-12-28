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
  beforeAll(ensureStandardRate);
  beforeAll(putFirstCompanyForward);
  afterAll(putFirstCompanyForward);
}
