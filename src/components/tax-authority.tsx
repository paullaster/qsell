'use client';

import { createContext, useContext, type ReactNode } from 'react';
import { taxAuthority, taxNumberLabel, type TaxAuthority } from '@/lib/tax-authorities';

/** The tax authority the company reports to (its code), null until the company names one. */
const TaxAuthorityContext = createContext<string | null>(null);

/** Gives every screen below it the company's tax authority, read on the server, so no screen assumes one. */
export function TaxAuthorityProvider({ code, children }: { code: string | null; children: ReactNode }) {
  return <TaxAuthorityContext.Provider value={code}>{children}</TaxAuthorityContext.Provider>;
}

/** The company's tax authority, or null while it has not named one. */
export function useTaxAuthority(): TaxAuthority | null {
  return taxAuthority(useContext(TaxAuthorityContext));
}

/** What the taxpayer's number is called here: the authority's own word, else "Tax ID". */
export function useTaxNumberLabel(): string {
  return taxNumberLabel(useContext(TaxAuthorityContext));
}

/** Whether the company reports to Kenya's KRA, so its eTIMS controls are shown. */
export function useKraEnabled(): boolean {
  return useContext(TaxAuthorityContext) === 'kra';
}
