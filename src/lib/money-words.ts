/**
 * An amount for a sentence or a label: "RWF 1,250" or "USD 1,250.00". The currency is the one the caller was given (the document's, or the
 * company's); with none, the amount stands alone. The digits after the point are the currency's own (none for RWF, two for USD) unless
 * the caller asks for a number. Nothing here knows a currency of its own (rule 29).
 */
export function moneyWords(amount: number, currency: string | null | undefined, digits?: number): string {
  const value = Number.isFinite(amount) ? amount : 0;
  const code = currency === null || currency === undefined ? '' : currency.trim().toUpperCase();
  if (code === '') return value.toLocaleString('en', { minimumFractionDigits: digits ?? 2, maximumFractionDigits: digits ?? 2 });
  if (digits === undefined) {
    try {
      return new Intl.NumberFormat('en', { style: 'currency', currency: code, currencyDisplay: 'code' }).format(value).replace(/\u00a0/g, ' ');
    } catch {
      // A code the platform does not know is written the plain way.
    }
  }
  return `${code} ${value.toLocaleString('en', { minimumFractionDigits: digits ?? 2, maximumFractionDigits: digits ?? 2 })}`;
}
