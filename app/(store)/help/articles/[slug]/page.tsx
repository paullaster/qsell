import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { drizzleDb } from '@/server/db/drizzle/client';
import { getContainer } from '@/server/di/container';
import { storefrontSeo } from '@/server/domains/storefront/seo';
import { publicArticle } from '@/server/domains/crm/knowledge';
import { HelpfulVote } from '@/components/store/HelpfulVote';
import { blocksOf } from '@/lib/crm-knowledge';
import { pageSocial } from '@/lib/seo/social';
import { absoluteUrl, breadcrumbJsonLd, jsonLdText } from '@/lib/product-seo';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const company = await getContainer().companySettings.ensureSeeded();
  const [article, { company: seo, base }] = await Promise.all([publicArticle(drizzleDb, company.id, slug), storefrontSeo()]);
  if (article === null) return { title: 'Not found', robots: { index: false } };
  const url = absoluteUrl(base, `/help/articles/${article.slug}`);
  return { title: article.title, description: article.summary, alternates: { canonical: `/help/articles/${article.slug}` }, ...pageSocial({ title: `${article.title} | ${seo.tradingName}`, description: article.summary, url, siteName: seo.tradingName }) };
}

export default async function HelpArticle({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const company = await getContainer().companySettings.ensureSeeded();
  const [article, { company: seo, base, ui }] = await Promise.all([publicArticle(drizzleDb, company.id, slug), storefrontSeo()]);
  if (article === null) notFound();
  const url = absoluteUrl(base, `/help/articles/${article.slug}`);
  const ld = { '@context': 'https://schema.org', '@type': 'Article', headline: article.title, description: article.summary, datePublished: article.publishedAt, dateModified: article.updatedAt, mainEntityOfPage: url, author: { '@type': 'Organization', name: seo.tradingName }, publisher: { '@type': 'Organization', name: seo.tradingName } };
  const trail = breadcrumbJsonLd([{ name: 'Shop', url: absoluteUrl(base, '/') }, { name: ui.support.name, url: absoluteUrl(base, '/help') }, { name: 'Help articles', url: absoluteUrl(base, '/help/articles') }, { name: article.title, url }]);
  return (
    <article className="space-y-6 pt-8 pb-16">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdText(ld) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdText(trail) }} />
      <p className="text-sm"><Link className="underline-offset-2 hover:underline" href="/help/articles">All help articles</Link></p>
      <header className="space-y-2">
        <h1 className="text-3xl font-bold text-fg-strong">{article.title}</h1>
        {article.categoryName === null ? null : <p className="text-xs font-semibold text-fg-muted">{article.categoryName}</p>}
        <p className="text-fg-muted">{article.summary}</p>
      </header>
      <div className="text-fg lg:columns-2 lg:gap-12 [&>*]:mb-4 [&>*]:break-inside-avoid">
        {blocksOf(article.body).map((b, n) => {
          const key = `${b.kind}-${String(n)}`;
          if (b.kind === 'heading') return <h2 key={key} className="pt-2 text-xl font-bold text-fg-strong">{b.text}</h2>;
          if (b.kind === 'list') return <ul key={key} className="list-disc space-y-1 pl-6">{b.items.map((i) => <li key={i}>{i}</li>)}</ul>;
          return <p key={key}>{b.text}</p>;
        })}
      </div>
      <HelpfulVote slug={article.slug} />
    </article>
  );
}
