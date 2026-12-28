import type { Metadata } from 'next';
import Link from 'next/link';
import { drizzleDb } from '@/server/db/drizzle/client';
import { getContainer } from '@/server/di/container';
import { storefrontSeo } from '@/server/domains/storefront/seo';
import { publicArticles } from '@/server/domains/crm/knowledge';
import { pageSocial } from '@/lib/seo/social';
import { absoluteUrl, breadcrumbJsonLd, jsonLdText } from '@/lib/product-seo';

export const dynamic = 'force-dynamic';

const first = (v: string | string[] | undefined): string => (Array.isArray(v) ? (v[0] ?? '') : (v ?? ''));

export async function generateMetadata({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }): Promise<Metadata> {
  const { company, base } = await storefrontSeo();
  const searched = first((await searchParams).q).trim() !== '';
  const description = `Answers to common questions from ${company.tradingName}: how to order, pay, get delivery and look after what you buy.`;
  return {
    title: 'Help articles',
    description,
    alternates: { canonical: '/help/articles' },
    // A search result page is not a page to rank: only the plain list is.
    ...(searched ? { robots: { index: false, follow: true } } : {}),
    ...pageSocial({ title: `Help articles | ${company.tradingName}`, description, url: absoluteUrl(base, '/help/articles'), siteName: company.tradingName }),
  };
}

export default async function HelpArticles({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const q = first(params.q).trim().slice(0, 100);
  const category = first(params.category).trim().slice(0, 80);
  const [{ base, ui }, company] = await Promise.all([storefrontSeo(), getContainer().companySettings.ensureSeeded()]);
  const articles = await publicArticles(drizzleDb, company.id, { query: q, categorySlug: category });
  const trail = breadcrumbJsonLd([{ name: 'Shop', url: absoluteUrl(base, '/') }, { name: ui.support.name, url: absoluteUrl(base, '/help') }, { name: 'Help articles', url: absoluteUrl(base, '/help/articles') }]);
  return (
    <article className="mx-auto max-w-3xl space-y-6 pb-16">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdText(trail) }} />
      <header className="space-y-2">
        <h1 className="text-3xl font-bold text-fg-strong">Help articles</h1>
        <form method="get" action="/help/articles" role="search" className="flex gap-2">
          <label htmlFor="help-q" className="sr-only">Search the help articles</label>
          <input id="help-q" name="q" defaultValue={q} maxLength={100} className="min-h-11 flex-1 rounded-lg border border-line bg-surface px-3 text-sm" placeholder="Search the help articles" />
          <button type="submit" className="min-h-11 rounded-lg bg-indigo-600 px-4 text-sm font-semibold text-white">Search</button>
        </form>
      </header>
      {articles.length === 0 ? <p className="text-fg-muted">{q === '' ? 'There are no help articles yet.' : 'No article matches that.'}</p> : (
        <ul className="space-y-3">
          {articles.map((a) => (
            <li key={a.id} className="rounded-xl border border-line bg-surface p-4">
              <h2 className="text-lg font-bold"><Link className="underline-offset-2 hover:underline" href={`/help/articles/${a.slug}`}>{a.title}</Link></h2>
              {a.categoryName === null ? null : <p className="text-xs font-semibold text-fg-muted">{a.categoryName}</p>}
              <p className="mt-1 text-fg">{a.summary}</p>
            </li>
          ))}
        </ul>
      )}
    </article>
  );
}
