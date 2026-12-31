/**
 * The tax authorities the system can work with. A company names the one it reports to (Company profile); until it does, nothing here applies:
 * no authority's screens, labels or checks are shown, and nothing is sent to anyone. Adding another authority is adding an entry here and the
 * adapter that talks to it; no screen assumes Kenya.
 */
export type TaxAuthorityCode = 'kra';

export interface TaxAuthority {
  code: TaxAuthorityCode;
  name: string;
  /** What the authority calls a taxpayer's number. */
  taxNumberLabel: string;
  /** A number as the authority writes it, to show as a hint. */
  taxNumberExample: string;
  /** The shape of a taxpayer's number. */
  taxNumberPattern: RegExp;
  /** The authority's electronic invoicing system, in words for a person. */
  invoicing: string;
}

export const TAX_AUTHORITIES: readonly TaxAuthority[] = [
  {
    code: 'kra',
    name: 'Kenya Revenue Authority (KRA)',
    taxNumberLabel: 'KRA PIN',
    taxNumberExample: 'P051234567Z',
    taxNumberPattern: /^[AP]\d{9}[A-Z]$/,
    invoicing: 'eTIMS',
  },
];

export function taxAuthority(code: string | null | undefined): TaxAuthority | null {
  return TAX_AUTHORITIES.find((a) => a.code === code) ?? null;
}

/** What a taxpayer's number is called for this company: the authority's own word, else "Tax ID". */
export function taxNumberLabel(code: string | null | undefined): string {
  return taxAuthority(code)?.taxNumberLabel ?? 'Tax ID';
}

/** Why a taxpayer's number cannot be right, or null. Checked against the authority's shape; with no authority only that something sensible was written. */
export function taxNumberProblem(value: string, code: string | null | undefined): string | null {
  const text = value.trim();
  if (text === '') return null;
  const authority = taxAuthority(code);
  if (authority === null) return /^[A-Za-z0-9][A-Za-z0-9 ./-]{2,39}$/.test(text) ? null : 'Write the tax number as it is on the certificate: letters and digits.';
  return authority.taxNumberPattern.test(text.toUpperCase()) ? null : `A ${authority.taxNumberLabel} looks like ${authority.taxNumberExample}.`;
}
