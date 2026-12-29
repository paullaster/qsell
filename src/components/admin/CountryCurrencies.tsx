'use client';

import { useState } from 'react';
import type { CurrencyConfig } from '@/types/index';
import type { Choice } from '@/lib/payment-options';
import { countryCurrenciesAction, saveCountryCurrencyAction } from '@/server/domains/places/actions';
import { useServerRead } from '@/components/ui/useServerRead';
import { DataList, type Column } from '@/components/ui/data-list/DataList';
import { InlineConfirm } from '@/components/ui/InlineConfirm';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { cardClass, primaryClass } from '@/components/ui/screen-kit';

interface Row {
  countryCode: string;
  country: string;
  currencyCode: string;
}

/**
 * The currency the company uses for everything to do with a country (rule 29). A country with no row here uses the company's own currency;
 * a company may say that everything for Uganda is in USD.
 */
export function CountryCurrencies({ base, currencies }: { base: string; currencies: readonly CurrencyConfig[] }) {
  const { value, reload } = useServerRead(() => countryCurrenciesAction(), 'country-currencies');
  const [country, setCountry] = useState<Choice | null>(null);
  const [currency, setCurrency] = useState<Choice | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const rows: Row[] = value !== null && value.ok ? value.data : [];

  const save = async (countryCode: string, currencyCode: string) => {
    setBusy(true);
    const result = await saveCountryCurrencyAction(countryCode, currencyCode);
    setBusy(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setError(null);
    setCountry(null);
    setCurrency(null);
    reload();
  };

  const columns: Column<Row>[] = [
    { id: 'country', header: 'Country', card: 'title', cell: (r) => <span className="font-semibold text-fg-strong">{r.country}</span> },
    { id: 'currency', header: 'Currency', cell: (r) => r.currencyCode },
    {
      id: 'actions',
      header: 'Actions',
      card: 'end',
      width: 'w-40',
      cell: (r) => (
        <span className="relative z-10">
          <InlineConfirm label={`Use ${base} for ${r.country} again`} action="Use the company’s currency" confirm="Yes, use it" busy={busy} onConfirm={() => void save(r.countryCode, '')} />
        </span>
      ),
    },
  ];

  return (
    <section className={`${cardClass} space-y-4`} aria-label="Currency by country">
      <div>
        <h2 className="text-base font-bold text-fg-strong">Currency by country</h2>
        <p className="mt-1 text-sm text-fg-muted">
          A country not listed here uses {base}. Give a country another currency when everything for it, such as its vendors, is in that currency.
        </p>
      </div>
      {error === null ? null : <p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-700 dark:text-red-300">{error}</p>}
      <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-3">
        <ChoicePicker label="Country" source="countries" choice={country} onChoice={setCountry} placeholder="Choose the country…" />
        <ChoicePicker label="Currency" source="company-currencies" choice={currency} onChoice={setCurrency} placeholder="Choose the currency…" disabled={currencies.length === 0} />
        <button type="button" disabled={busy || country === null || currency === null} onClick={() => country !== null && currency !== null && void save(country.id, currency.id)} className={primaryClass}>
          {busy ? 'Saving…' : 'Use this currency'}
        </button>
      </div>
      <DataList label="Currency by country" rows={rows} rowKey={(r) => r.countryCode} columns={columns} loading={value === null} empty={`Every country uses ${base}.`} />
    </section>
  );
}
