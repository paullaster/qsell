import { eq, sql, type SQL } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { currencies, financeSettings } from '@/server/db/drizzle/schema';
import { FinanceError } from '@/server/domains/finance/errors';
import { isoCurrency } from '@/lib/iso-currencies';

type Reader = Pick<DrizzleDb, 'select'>;
type Writer = Pick<DrizzleDb, 'select' | 'insert'>;

/**
 * The company's currency has one source: `finance_settings.base_currency`, chosen once when the books are set up.
 * Everything that is given no currency uses it. Nothing else holds, copies or flags it (rule 29).
 */
export async function baseCurrencyOf(db: Reader, companyId: string): Promise<string | null> {
  const [row] = await db.select({ code: financeSettings.baseCurrency }).from(financeSettings).where(eq(financeSettings.companyId, companyId));
  return row?.code ?? null;
}

/** The same, for work that cannot go on without it: says what to set up instead of guessing. */
export async function requireBaseCurrency(db: Reader, companyId: string): Promise<string> {
  const code = await baseCurrencyOf(db, companyId);
  if (code === null) throw new FinanceError('CURRENCY_NOT_SET_UP', COMPANY_CURRENCY_MISSING);
  return code;
}

export const COMPANY_CURRENCY_MISSING = 'The company’s currency has not been chosen yet. Choose it under Finance when you set up the books.';

/** `true` for the row of the currency list that is the company's base currency: the flag is worked out from the source, never stored. */
export function isBaseCurrencySql(companyId: string, code: SQL | typeof currencies.code = currencies.code): SQL<boolean> {
  return sql<boolean>`${code} = (SELECT ${financeSettings.baseCurrency} FROM ${financeSettings} WHERE ${financeSettings.companyId} = ${companyId}::uuid)`;
}

/**
 * Puts the base currency on the company's list at a rate of 1, switched on, with the name, symbol and digits of the standard list.
 * The base currency is always on the list and is never switched off or deleted (rule 29).
 */
export async function ensureBaseOnList(db: Writer, code: string): Promise<void> {
  const known = isoCurrency(code);
  if (known === undefined) throw new FinanceError('CURRENCY_UNKNOWN', `${code} is not on the standard list of currencies.`);
  await db
    .insert(currencies)
    .values({ code: known.code, name: known.name, symbol: known.symbol, decimalDigits: known.decimals, exchangeRate: '1', isEnabled: true })
    .onConflictDoUpdate({ target: currencies.code, set: { exchangeRate: '1', isEnabled: true, updatedAt: new Date() } });
}
