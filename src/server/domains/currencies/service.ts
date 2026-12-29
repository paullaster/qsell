import { getContainer } from '@/server/di/container';
import { broadcastRealtime } from '@/server/realtime';
import type { CurrencyConfig } from '@/types/index';
import { toCurrency } from '@/server/domains/catalog/mappers';
import { baseCurrencyOf, COMPANY_CURRENCY_MISSING } from './base';
import { isoCurrency } from '@/lib/iso-currencies';
import { has } from '@/lib/values';
import { SettingsError } from '@/server/domains/settings/errors';

/** What the currencies screen needs to know about the company's currency: the one source (rule 29), null until the books are set up. */
export interface FinanceLink {
  financeBase: string | null;
}

function repo() {
  return getContainer().catalog;
}

async function companyBase(): Promise<{ companyId: string; base: string | null }> {
  const container = getContainer();
  const company = await container.companySettings.ensureSeeded();
  return { companyId: company.id, base: await baseCurrencyOf(container.db, company.id) };
}

/** The company's own list of currencies, backed by the `currencies` table. The base currency is on it at a rate of 1 and stays there. */
export class CurrencyDomainService {
  static async getAll(): Promise<CurrencyConfig[]> {
    const [rows, { base }] = await Promise.all([repo().listCurrencies(), companyBase()]);
    return rows.map((row) => toCurrency(row, base));
  }

  /**
   * The currencies for the admin screen, each marked with the books' rate that decides its rate, when there is one.
   * The books' rate wins: it is dated and audited, and the shop follows it (see FxService.syncDisplayRates).
   */
  static async getAllForAdmin(): Promise<{ currencies: CurrencyConfig[]; link: FinanceLink }> {
    const container = getContainer();
    const { companyId, base } = await companyBase();
    const [rows, governing] = await Promise.all([repo().listCurrencies(), container.finance.fx.governing(container.db, companyId)]);
    return {
      currencies: rows.map((row) => ({ ...toCurrency(row, base), financeRate: row.code === base ? null : (governing.rates.get(row.code) ?? null) })),
      link: { financeBase: base },
    };
  }

  /** Brings the shop's rates in line with the books' (after a currency was added or enabled, or when a day starts). */
  static async syncWithBooks(): Promise<string[]> {
    const container = getContainer();
    const company = await container.companySettings.ensureSeeded();
    const changed = await container.finance.fx.syncDisplayRates(container.db, company.id);
    if (changed.length > 0) void broadcastRealtime('currency_update', { type: 'rates_synced', codes: changed });
    return changed;
  }

  static async getByCode(code: string): Promise<CurrencyConfig | undefined> {
    const [row, { base }] = await Promise.all([repo().getCurrencyByCode(code), companyBase()]);
    return row ? toCurrency(row, base) : undefined;
  }

  /** Adds a currency of the standard list to the company's list. The name, symbol and digits come from the list unless the person changed them. */
  static async create(data: CurrencyConfig): Promise<CurrencyConfig> {
    const code = data.code.toUpperCase().trim();
    const known = isoCurrency(code);
    if (known === undefined) throw new SettingsError('Choose the currency from the list.', 'INVALID');
    const { base } = await companyBase();
    if (base === null) throw new SettingsError(COMPANY_CURRENCY_MISSING, 'INVALID');
    if (code === base) throw new SettingsError(`${code} is the company’s own currency and is already on the list.`, 'INVALID');
    if (!(data.exchangeRate > 0)) throw new SettingsError(`Enter how many ${base} one ${code} is worth.`, 'INVALID');
    if (await repo().getCurrencyByCode(code)) throw new SettingsError(`${code} is already on the list.`, 'INVALID');
    const row = await repo().upsertCurrency({
      code,
      name: has(data.name) ? data.name.trim() : known.name,
      symbol: has(data.symbol) ? data.symbol.trim() : known.symbol,
      exchangeRate: String(data.exchangeRate),
      decimalDigits: data.decimalDigits ?? known.decimals,
      symbolPosition: data.symbolPosition ?? 'prefix',
      isEnabled: data.isEnabled ?? true,
      flagEmoji: data.flagEmoji ?? null,
    });
    await CurrencyDomainService.syncWithBooks();
    const created = toCurrency((await repo().getCurrencyByCode(row.code)) ?? row, base);
    void broadcastRealtime('currency_update', { type: 'created', currency: created });
    return created;
  }

  static async update(code: string, updates: Partial<CurrencyConfig>): Promise<CurrencyConfig> {
    const upper = code.toUpperCase().trim();
    const existing = await repo().getCurrencyByCode(upper);
    if (!existing) throw new SettingsError(`Currency ${upper} not found`, 'NOT_FOUND');
    const { base } = await companyBase();

    if (upper === base) {
      if (updates.isEnabled === false) throw new SettingsError(`${upper} is the company’s own currency and cannot be switched off.`, 'INVALID');
      if (updates.exchangeRate !== undefined && updates.exchangeRate !== 1) throw new SettingsError(`${upper} is the company’s own currency; its rate is always 1.`, 'INVALID');
    }

    // A screen that sends the whole form back unchanged must not trip this: compare at the precision the rate is stored at.
    if (updates.exchangeRate !== undefined && Number(updates.exchangeRate.toFixed(8)) !== Number(existing.exchangeRate)) {
      const { currencies: all } = await CurrencyDomainService.getAllForAdmin();
      const books = all.find((c) => c.code === upper)?.financeRate ?? null;
      if (books !== null) {
        throw new SettingsError(`The rate of ${upper} comes from Finance → Exchange rates (1 ${upper} = ${Number(books.rate)} since ${books.since}). Change it there: the shop follows it.`, 'INVALID');
      }
    }

    const row = await repo().updateCurrency(upper, {
      ...(updates.name !== undefined ? { name: updates.name } : {}),
      ...(updates.symbol !== undefined ? { symbol: updates.symbol } : {}),
      ...(updates.exchangeRate !== undefined
        ? { exchangeRate: String(updates.exchangeRate) }
        : {}),
      ...(updates.decimalDigits !== undefined ? { decimalDigits: updates.decimalDigits } : {}),
      ...(updates.symbolPosition !== undefined
        ? { symbolPosition: updates.symbolPosition }
        : {}),
      ...(updates.isEnabled !== undefined ? { isEnabled: updates.isEnabled } : {}),
      ...(updates.flagEmoji !== undefined ? { flagEmoji: updates.flagEmoji ?? null } : {}),
    });
    if (!row) throw new SettingsError(`Currency ${upper} not found`, 'NOT_FOUND');

    await CurrencyDomainService.syncWithBooks();
    const updated = toCurrency((await repo().getCurrencyByCode(upper)) ?? row, base);
    void broadcastRealtime('currency_update', { type: 'updated', currency: updated });
    return updated;
  }

  static async remove(code: string): Promise<boolean> {
    const upper = code.toUpperCase().trim();
    const existing = await repo().getCurrencyByCode(upper);
    if (!existing) return false;

    const { base } = await companyBase();
    if (upper === base) {
      throw new SettingsError(`${upper} is the company’s own currency and cannot be deleted.`, 'INVALID');
    }

    const deleted = await repo().deleteCurrency(upper);
    if (deleted) {
      void broadcastRealtime('currency_update', { type: 'deleted', currencyCode: upper });
    }
    return deleted;
  }
}
