import { type CurrencyConfig } from '@/types/index';
import { isoCurrency } from '@/lib/iso-currencies';

/** No built-in currency catalog: the company's own list is configured in admin (rule 29). */
export const DEFAULT_CURRENCIES: CurrencyConfig[] = [];

/** A currency the company has not put on its list yet, written the way the standard list writes it (its own symbol and digits, at a rate of 1). */
function fromStandardList(code: string): CurrencyConfig | null {
  const known = isoCurrency(code);
  if (known === undefined) return null;
  return {
    code: known.code,
    name: known.name,
    symbol: known.symbol,
    exchangeRate: 1,
    isBaseCurrency: false,
    decimalDigits: known.decimals,
    symbolPosition: 'prefix',
    isEnabled: true,
    updatedAt: '',
  };
}

/** An amount in the currency given, converted by that currency's rate. The currency is always the caller's: there is no default one. */
export function formatPriceWithCurrency(
  baseAmount: number,
  currency: CurrencyConfig | string,
  customCurrencies: CurrencyConfig[] = DEFAULT_CURRENCIES,
): string {
  if (Number.isNaN(baseAmount)) {
    return '0';
  }

  const currConfig: CurrencyConfig | null =
    typeof currency === 'string'
      ? (customCurrencies.find((c) => c.code.toUpperCase() === currency.toUpperCase()) ?? fromStandardList(currency))
      : currency;
  if (currConfig === null) {
    return `${String(currency)} ${baseAmount.toLocaleString('en', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }

  const converted = baseAmount * currConfig.exchangeRate;

  const formattedNumber = converted.toLocaleString('en', {
    minimumFractionDigits: currConfig.decimalDigits,
    maximumFractionDigits: currConfig.decimalDigits,
  });

  if (currConfig.symbolPosition === 'suffix') {
    return `${formattedNumber} ${currConfig.symbol}`;
  }
  return `${currConfig.symbol} ${formattedNumber}`;
}
