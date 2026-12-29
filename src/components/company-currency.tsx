'use client';

import { createContext, useContext, type ReactNode } from 'react';
import { moneyWords } from '@/lib/money-words';

/** The company's currency (rule 29), null until the books are set up. Nothing here has a value of its own: it is only what the server was told. */
const CompanyCurrencyContext = createContext<string | null>(null);

/** Gives every screen below it the company's currency, read on the server, so no screen writes one of its own. */
export function CompanyCurrencyProvider({ currency, children }: { currency: string | null; children: ReactNode }) {
  return <CompanyCurrencyContext.Provider value={currency}>{children}</CompanyCurrencyContext.Provider>;
}

/** The company's currency code, or null while it has not been chosen. */
export function useCompanyCurrency(): string | null {
  return useContext(CompanyCurrencyContext);
}

/** Writes an amount in the company's currency ("RWF 1,250.00"); with no currency chosen yet, the amount alone. */
export function useMoney(): (amount: number, digits?: number) => string {
  const currency = useCompanyCurrency();
  return (amount, digits) => moneyWords(amount, currency, digits);
}

/** " (RWF)" for a label that names the currency an amount is typed in; nothing while the company has not chosen one. */
export function useCurrencyNote(): string {
  const currency = useCompanyCurrency();
  return currency === null ? '' : ` (${currency})`;
}
