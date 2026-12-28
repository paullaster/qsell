import type { MetadataRoute } from 'next';
import { drizzleDb } from '@/server/db/drizzle/client';
import { getContainer } from '@/server/di/container';
import { publicArticles } from '@/server/domains/crm/knowledge';
import { StorefrontCatalog } from '@/server/domains/catalog/storefront-service';
import { storefrontSeo } from '@/server/domains/storefront/seo';
import { absoluteUrl } from '@/lib/product-seo';
import { policyAddress } from '@/config/company-ui';
import { has } from '@/lib/values';
import { productHref } from '@/lib/product-link';
import { storefrontHref } from '@/lib/storefront-search';

// Built from the live catalog on each request, like the rest of the shop.
export const dynamic = 'force-dynamic';

/** Every page a search engine should know: the shop, each category, each product and each policy. */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const [{ base, ui }, products, categories, articles] = await Promise.all([
    storefrontSeo(),
    StorefrontCatalog.sitemapProducts(),
    StorefrontCatalog.categories(),
    getContainer().companySettings.ensureSeeded().then(async (c) => await publicArticles(drizzleDb, c.id, { limit: 500 })),
  ]);
  return [
    { url: absoluteUrl(base, '/'), changeFrequency: 'daily', priority: 1 },
    { url: absoluteUrl(base, '/help'), changeFrequency: 'monthly', priority: 0.5 },
    ...(articles.length === 0 ? [] : [{ url: absoluteUrl(base, '/help/articles'), changeFrequency: 'weekly' as const, priority: 0.5 }]),
    ...articles.map((a) => ({ url: absoluteUrl(base, `/help/articles/${a.slug}`), lastModified: a.updatedAt, changeFrequency: 'monthly' as const, priority: 0.6 })),
    { url: absoluteUrl(base, '/platform'), changeFrequency: 'monthly', priority: 0.4 },
    ...categories.map((category) => ({ url: absoluteUrl(base, storefrontHref({ category: category.slug })), changeFrequency: 'daily' as const, priority: 0.7 })),
    ...products.map((product) => ({
      url: absoluteUrl(base, productHref(product)),
      lastModified: product.updatedAt,
      changeFrequency: 'weekly' as const,
      priority: 0.8,
      ...(has(product.imageUrl) ? { images: [absoluteUrl(base, product.imageUrl)] } : {}),
    })),
    ...ui.policies.map((page) => ({ url: absoluteUrl(base, policyAddress(page)), changeFrequency: 'monthly' as const, priority: 0.3 })),
  ];
}
