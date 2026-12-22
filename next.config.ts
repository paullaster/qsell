import type { NextConfig } from 'next';
import { withSentryConfig } from '@sentry/nextjs/config';

const serverActionAllowedOrigins = (
  process.env.SERVER_ACTION_ALLOWED_ORIGINS ?? 'omnicommerce.brainsporellc.com'
)
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

const nextConfig: NextConfig = {
  // The end-to-end run builds into its own folder so it never disturbs a running dev server.
  ...(process.env.NEXT_DIST_DIR === undefined ? {} : { distDir: process.env.NEXT_DIST_DIR }),
  experimental: {
    agentUpgrade: 'security',
    // Leave room for multipart metadata around the 2 MB logo-file limit.
    serverActions: {
      bodySizeLimit: '3mb',
      allowedOrigins: serverActionAllowedOrigins,
    },
  },
  // The dev server defaults to localhost, but phones on the same LAN open the
  // app by the laptop's private IP. Allow the current LAN origin for dev HMR
  // so the page hydrates and React touch/click handlers attach on mobile.
  ...(process.env.NODE_ENV === 'development'
    ? {
        allowedDevOrigins: (process.env.DEV_ALLOWED_ORIGINS ?? '192.168.100.154')
          .split(',')
          .map((origin) => origin.trim())
          .filter(Boolean),
      }
    : {}),
  // Produces a minimal, self-contained server in .next/standalone for Docker.
  output: 'standalone',
  // Keeps client/server assets aligned when deployments are rolled forward.
  deploymentId: process.env.DEPLOYMENT_VERSION,
  images: {
    formats: ['image/avif', 'image/webp'],
    minimumCacheTTL: 60 * 60 * 24,
    remotePatterns: [
      { protocol: 'https', hostname: '**' },
      { protocol: 'http', hostname: '**' },
    ],
  },
  // Settings that moved under Sales, and reports that moved under /admin/reports, keep working at their old addresses
  // (bookmarks, links in emails and notes).
  redirects() {
    const settings: [string, string][] = ['registers', 'offline-selling', 'partial-billing'].map(
      (name) => [`/admin/settings/${name}`, `/admin/settings/sales/${name}`],
    );
    settings.push(['/admin/finance/advances/rules', '/admin/settings/finance/advance-payments']);
    settings.push(['/admin/vendors/payment-rules', '/admin/settings/finance/payment-voucher']);
    const reports: [string, string][] = [
      ['/admin/finance/trial-balance', '/admin/reports/trial-balance'],
      ['/admin/finance/receivables/ageing', '/admin/reports/receivables-ageing'],
      ['/admin/vendors/reports', '/admin/reports/vendor-reports'],
      ['/admin/vendors/scorecards', '/admin/reports/vendor-scorecards'],
      ['/admin/delivery/reports', '/admin/reports/delivery-report'],
      ['/admin/delivery/performance', '/admin/reports/delivery-performance'],
      ['/admin/delivery/late', '/admin/reports/late-deliveries'],
      ['/admin/pricing/insights', '/admin/reports/pricing-insights'],
      ['/admin/analytics', '/admin/reports/customer-analytics'],
    ];
    // Petty cash is its own module now; its old addresses under Vendor Management keep working.
    const pettyCash: [string, string][] = [
      ['/admin/vendors/petty-cash', '/admin/petty-cash'],
      ['/admin/vendors/petty-cash/:path*', '/admin/petty-cash/:path*'],
    ];
    return [...settings, ...reports, ...pettyCash].map(([source, destination]) => ({
      source,
      destination,
      permanent: true,
    }));
  },
  headers() {
    return [
      {
        source: '/:path*',
        // Gates the JS Self-Profiling API that browserProfilingIntegration needs.
        // Without it, browser profiling silently no-ops even in Chromium.
        headers: [{ key: 'Document-Policy', value: 'js-profiling' }],
      },
    ];
  },
};

export default withSentryConfig(nextConfig, {
  // For all available options, see:
  // https://www.npmjs.com/package/@sentry/webpack-plugin#options

  org: 'brainspore-llc',

  project: 'omnicommerce-instance',

  // Only print logs for uploading source maps in CI
  silent: process.env.CI !== 'true',

  // For all available options, see:
  // https://docs.sentry.io/platforms/javascript/guides/nextjs/manual-setup/

  // Upload a larger set of source maps for prettier stack traces (increases build time)
  widenClientFileUpload: true,

  // Route browser requests to Sentry through a Next.js rewrite to circumvent ad-blockers.
  // This can increase your server load as well as your hosting bill.
  // Note: Check that the configured route will not match with your Next.js middleware, otherwise reporting of client-
  // side errors will fail.
  tunnelRoute: '/monitoring',

  webpack: {
    // Enables automatic instrumentation of Vercel Cron Monitors. (Does not yet work with App Router route handlers.)
    // See the following for more information:
    // https://docs.sentry.io/product/crons/
    // https://vercel.com/docs/cron-jobs
    automaticVercelMonitors: true,

    // Tree-shaking options for reducing bundle size
    treeshake: {
      // Automatically tree-shake Sentry logger statements to reduce bundle size
      removeDebugLogging: true,
    },
  },
});
