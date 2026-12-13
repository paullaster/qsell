import type { MetadataRoute } from 'next';
import { storefrontSeo } from '@/server/domains/storefront/seo';

export const dynamic = 'force-dynamic';

/** Lets a member of the warehouse staff add the app to their phone's home screen, named after the company. */
export default async function manifest(): Promise<MetadataRoute.Manifest> {
  const { company } = await storefrontSeo();
  return {
    name: `${company.tradingName} warehouse`,
    short_name: 'Warehouse',
    description: 'Put away, pick, refill and move stock.',
    id: '/warehouse',
    start_url: '/warehouse',
    scope: '/warehouse',
    display: 'standalone',
    orientation: 'portrait',
    background_color: '#ffffff',
    theme_color: company.primaryColor,
  };
}
